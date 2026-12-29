import * as moduleApi from 'node:module';
import { settleLentScreen, TERMINAL_ATTACH_ENV } from './terminalAttachSpawn';
import { terminalAttachRecordPath } from '@/utils/terminalAttachEndpoint';
import { AGENT_PLAN_DESCRIPTOR_ENV } from '@/launcher/agentPlanLaunch';
import { bundledSeccompFilterPresent, residentModulesEnabled, startResidentModuleHost } from './residentModuleHost';
import { bindPersonalEndpointLease, assertPersonalEndpointWorkspace, personalEndpointEnvironment, releasePersonalEndpointEnvironment, personalEndpointMarker, PERSONAL_ENDPOINT_BINDING_ENV, type PersonalEndpointSelection } from './personalLlmEndpoint';

import { createBrowserSessionReconnect } from './browserSessionReconnect';
import { readBrowserTaskPidStartTime } from './browserTaskSessionOwner';
import { createBrowserNativeDeviceProof, type BrowserNativeDeviceSigner } from './browserNativeDeviceProof';
import { createManualPersonalSpawn, MANUAL_PERSONAL_ENV } from './manualPersonalClaude';
import { enableDaemonAclWorker } from './standaloneLaunchJournal';
import { createOwnedContactIdentity, createOwnedSpawnRuntime, createOwnedStartGuard, ownedSessionAuthorship } from './ownedSpawnRuntime';
import { ownershipHappyOrigin, ownershipTrustEnv } from './sessionOwnershipTrust';
import { createAgentCallerLaunches, ownerContactSwitchOn, readOwnerContactTrust, type OwnedLaunchLineage } from './agentCallerLaunches';
import { createAgentCallerBindingStore } from './agentCallerBindingStore';
import { drainWorktreeOperations } from './worktreeOps';
import { drainBashRpcs } from '@/modules/common/bashRpcScheduler';
import { createMachineSetupTokenProtocol, MachineRotationError } from './machineSetupTokenProtocol';
import { chooseLaunchRotation, createMachineRotationResolver } from './machineRotationResolver';
import { discoverMachineSetupTokenSession, discoverWorkMachineSetupTokenSession } from './machineSetupTokenRecovery';
import { createMachineSetupTokenJournal } from './machineSetupTokenJournal';
import { createMachineSetupTokenRuntime, type MachineSetupTokenRuntime } from './machineSetupTokenRuntime';
import { createDeviceOrgPinStore, migrateLegacyDeviceState } from './deviceOrgPinStore';
import { spawnRefusalForRemoval, worktreeRemovalReservations } from './worktreeRemovalReservations';
import { createDeviceEnrollment } from './deviceEnrollment';
import { createOrgSubagentRuntime, readOrgSubagentRegistration } from './orgEndpointSubagentRuntime';
import { ORG_SUBAGENT_OPERATION_ENV } from '@/utils/childEnv';
import { createMachineTypeMarker } from './machineTypeMarker';
import { createSharedPcAutoConfirm } from './sharedPcAutoConfirm';
import { loadOrCreateDeviceKeys } from './deviceKeys';
import { openWorkMachineCredentials, readWorkMachineExecutionBinding, watchWorkMachineCredential } from './workMachineCredential';
import { prepareWorkMachineNewSession } from './workMachineNewSession';
import { deliverAutomationConversation } from './automations/automationConversationRunner';
import { scopeResumeSelection } from './sessionWriteScopeRestart';
import { applySimulatorLaunch, simulatorLaunch } from '@/sandbox/iosSimulator';
import { readMachineSandboxPolicyMode } from '@/sandbox/sandboxPolicy';
import { createSessionWriteScopeRuntime, isSessionWriteScopeLaunch, type SessionWriteScopeRuntime } from './sessionWriteScopeRuntime';
import { CheckpointRetention } from '@/checkpoint/checkpointRetention';
import { CheckpointRetentionSchedule } from '@/checkpoint/checkpointRetentionSchedule';
/** Happy daemon lifecycle, child-session spawning and resumption, and browser attention delivery. */
import { configureWindowsTerminalHost } from './remoteTerminal';
import { inspectStandaloneCandidatePresence, assertStandaloneCandidateIdentity, readStandaloneCandidateId, createStandaloneWindowsRuntime, acceptsStandaloneWindowsProvider, acceptsStandaloneWindowsLaunch } from './standaloneWindowsRuntime';
import { DIFFICULTY_CLASSIFIER_REVISION } from './difficultyRoutingArtifacts';
import { healInstallArtifacts } from './installArtifactsHeal';
import fs from 'fs/promises';
import os from 'os';
import { createAgentDelegationStore } from './agentDelegationStore';
import { delegationConcurrencyLimit } from './agentDelegationMethods';
import { createAgentDelegationRelayHost } from './agentDelegationRelayHost';
import { readAgentRelationHost } from './agentRelationAuthority';
import * as tmp from 'tmp';
import axios from 'axios';
import * as z from 'zod';
import { WRITE_FILE_ATTEMPT_CAPABILITY } from '@/modules/common/writeFileAttempts';
import { AUTOMATION_PROTOCOL_VERSION, PROJECT_PURGE_CAPABILITY, RPC_BINDING_CAPABILITY, SEALED_SPAWN_ENV_CAPABILITY, WORKSPACE_SYNC_CAPABILITY, WORKTREE_OPS_CAPABILITY } from '@slopus/happy-wire';
import { createHash, randomUUID } from 'node:crypto';
import { createScriptAutomationWorker, ScriptRequestError } from './automations/scriptAutomationWorker';
import { prepareManagedScriptRuntime, probeManagedScriptEngine, recoverManagedScriptContainers } from './automations/managedScriptRuntime';
import { runManagedScript } from './automations/managedScriptRunner';

import { ApiClient } from '@/api/api';
import { TrackedSession, SessionEncryptionData } from './types';
import { CHAT_ATTACHMENT_MCP_NAME, createChatAttachmentLaunches, stageOnOwnPc, type ChatAttachmentLaunch, type ChatAttachmentLaunchBinding } from './chatAttachmentLaunch';
import { createChatAttachmentExecutions } from './chatAttachmentExecutions';
import { MachineMetadata, DaemonState, Metadata, Machine, Session, SPAWN_SESSION_KEY_CAPABILITY } from '@/api/types';
import {
  type RecoverSessionOptions,
  type RecoverSessionResult,
  type ResumeSessionResult,
  type SpawnSessionOptions,
  type SpawnSessionResult,
} from '@/modules/common/registerCommonHandlers';
import { LIST_FILES_PAGE_CAPABILITY } from '@/modules/common/listFilesPageCapability';
import { FIXED_READ_RPCS_CAPABILITY } from './fixedReadRpcsCapability';
import { BASH_PREFIX_MATCHER_CAPABILITY } from '@/claude/utils/bashPrefixMatcher';
import { logger } from '@/ui/logger';
import { authAndSetupMachineIfNeeded } from '@/ui/auth';
import { reseedCompanyKey, settleMachineControl } from '@/datakey/machineControl';
import { backfillViewerPublicKey } from '@/datakey/viewerKeyBackfill';
import { createCompanyKeyReseedHandler } from './companyKeyReseedHandler';
import type { PayloadTrust } from '@/daemon/automations/payloadTrust';
import { createMachineControlIo } from '@/datakey/machineControlIo';
import { configuration } from '@/configuration';
import { startCaffeinate, stopCaffeinate } from '@/utils/caffeinate';
import { normalizeSessionSource, type SessionSource } from '@/utils/sessionSource';
import { capabilitiesBeforeStart } from '@/utils/createSessionMetadata';
import packageJson from '../../package.json';
import { getEnvironmentInfo } from '@/ui/doctor';
import { captureSpawnOutputStdio, closeCapturedSpawnOutputStdio, ownSpawnLogFileName, preflightInstalledHappyCLI, readCapturedSpawnOutputTail, resolveHappyCliSpawnCommand, spawnHappyCLI, startDetachedHappyCLI } from '@/utils/spawnHappyCLI';
import {
  writeDaemonState,
  writeDaemonStateDebounced,
  flushDaemonState,
  DaemonLocallyPersistedState,
  PersistedTrackedSession,
  readDaemonState,
  acquireDaemonLock,
  readDaemonLockHolderPid,
  releaseDaemonLock,
  isPidAlive,
  readPersistedSessions,
  hardenHappyHomePermissions,
  persistSession,
  persistSessionDurably,
  persistPreparedMachineLaunch,
  recoverPreparedMachineLaunch,
  preparedMachineLaunchHomeDirs,
  readCredentials,
  parseCredentials,
  readSettings,
} from '@/persistence';
import { persistSetupTokenBinding, recoverSetupTokenBindingPersistence } from './setupTokenBindingPersistence';
import { decideResumeCredentials, readStagedTokenFromHomeDir, tokensShareIdentity } from './resumeCredentials';

import { cleanupDaemonState, isDaemonRunningCurrentlyInstalledHappyVersion, stopDaemon } from './controlClient';
import { preflightDaemonControlServer, startDaemonControlServer } from './controlServer';
import { createAgentBrowserPhoneRelay, PHONE_RELAY_TIMEOUT_MS } from './agentBrowserPhoneRelay';
import { createScodeDesktopRelay, type ScodeDesktopRelay } from './scodeDesktopRelay';
import { createRemoteFolderApproval } from './remoteFolderApproval';
import { resolveMachineLockdownPolicy } from './machineLockdownPolicy';
import { createLocalCodexSkillControl } from './localCodexSkills';
import { approvedCodexSkillDirectory, createCodexSkillListHandler } from '@/codex/codexSkillCatalog';
import { BrowserBridge } from './browserBridge';
import { BrowserLocalSetup, shouldEnableBrowserLocalSetup } from './browserLocalSetup';
import { fetchBrowserExtensionScope } from './browserExtensionScope';
import { writeBrowserBridgeOwnerHome } from './browserBridgeOwner';
import { readBrowserSetupPolicy, writeBrowserSetupPolicy, localBrowserExtensionMetadata } from './browserLocalSetupStore';
import { BrowserSessionBrokerClient } from './browserSessionBrokerContract';
import { getBusyDaemonTerminalCount, getDaemonTerminalSessionCount, type DaemonTerminalEntry } from './daemonTerminalSessions';
import { TerminalWorkerHost } from './terminalWorker/workerHost';
import { decideTerminalSurvival, keepsWorkerTerminalsOnExit, terminalWorkersEnabled, type TerminalSurvivalDecision } from './terminalWorker/survivalDecision';
import { installedWorkerProtocolMatches } from './terminalWorker/installedProtocol';
import { isWorkerPtySession } from './terminalWorker/workerPtySession';
import { startBrowserBridgeServer, retryBrowserBridgeServer, DEFAULT_BROWSER_BRIDGE_PORT, resolveBrowserBridgeHost } from './browserBridgeServer';
import { readOrCreateBrowserBridgeToken } from './browserBridgeToken';
import { prepareBrowserNativeMessaging, registerBrowserNativeHost } from './browserNativeHostRegistration';
import { resolveExtensionDir, resolveExtensionId } from '@/commands/browser';
import { handoffToReplacedBundle, prepareDaemonStartup, resolveStatePreservation } from './handoff';
import { createBundleRemovalWatcher, createBundleReplacementWatcher, readOwnDaemonIdentity } from './daemonIdentity';
import { daemonRestartingRefusal } from './restartDrainLifecycle';
import { countInTurnSessions, createAdmittedLaunchCounter, type RestartDrainActivity } from './restartDrain';
import { createDaemonRestartDrainRuntime, type DaemonRestartDrainRuntime } from './restartDrainRuntime';
import type { RestartDrainControlPort } from './restartDrainRoutes';
import { resolveDaemonStateOwnership } from './daemonStateOwnership';
import { createPortRegistry } from './portRegistry';
import { stageUserCredentials, unstageUserCredentials, sweepOrphanUserHomeDirs } from './stageUserCredentials';
import { existsSync, rmSync, statSync } from 'fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'path';
import { projectPath } from '@/projectPath';
import { getTmuxUtilities, isTmuxAvailable, parseTmuxSessionIdentifier, formatTmuxSessionIdentifier } from '@/utils/tmux';
import { selectTmuxSpawn } from './tmuxSpawnSelection';
import { expandEnvironmentVariables } from '@/utils/expandEnvVars';
import {
  AI_AUTH_SELECTION_CAPABILITY,
  applyAppliedAiAuthSourceEnv,
  applyConfirmedPromptDeliveryFlag,
  buildManagedSessionSpawnEnvironment,
  buildResumedSessionSpawnEnvironment,
  buildSessionRequesterEnv,
  buildSpawnRequestEnvironment,
  BROWSER_CONTINUATION_ENV,
  captureSaycodeAgentEnvironment,
  honorsManagedAiCredentials,
  isUnsafeRequestKey,
  requestEnvironmentReachingSession,
  overlayManagedCredentialEnvironment,
  stripManagedCredentialConflicts,
  verifyAiAuthSelection,
  type AiAuthSelection,
  type SetupTokenBinding,
  readSetupTokenResumeSelection,
  readOrgEndpointResumeSelection,
  readAppliedOrgLlmEndpoint,
  isMachineSetupTokenBinding,
  sharedMachineSetupTokenAccount,
  ORG_ENDPOINT_BINDING_ENV,
  SETUP_TOKEN_BINDING_ENV,
  SETUP_TOKEN_RESUME_REBOUND_ENV,
} from './sessionEnv';
import { RESIDENT_MODULE_HOST_ENV, sanitizeChildEnv } from '@/utils/childEnv';
import { resolveRecoveredInputEvidenceEnvironment } from '@/utils/inputEvidenceSettings';
import { createSetupTokenAccountSwitch, type SetupTokenAccountSwitch } from './setupTokenAccountSwitch';
import { createOrgLlmEndpointStudioClient } from './orgLlmEndpointStudio';
import { createOrgEndpointStartReporter } from './orgLlmEndpointStartReport';
import { isOrgEndpointBoundMetadata, orgEndpointParentRefusal } from './orgEndpointSessionMarker';
import { createSetupTokenCapacityFence, proveCapacityProcessesStopped } from './setupTokenCapacityFence';
import { createCollectorSchedule } from './collectorSchedule';
import { freshResumeSelection, organizationResumeRefusal, resumeSetupTokenEnvironment, shareResumeInFlight, type ResumeAuthRequirement, type ResumedCredentials } from './resumeSetupTokenRebind';
import type { AiAuthSource } from '@/usage/aiAuthSource';
import { detectCLIAvailability } from '@/utils/detectCLI';
import { buildResumeLaunch, resumeLaunchAgent } from '@/resume/handleResumeCommand';
import { agentMcpServerNames, prepareLaunchMcpServers, type LaunchMcpRequest, type PreparedLaunchMcpServers } from '@/aplus/launchMcpServers';
import { stageLaunchMcpServersSeedFile } from '@/aplus/launchMcpSeed';
import { buildEnvKeyReport, encodeEnvKeyReport, ENV_KEY_REPORT_ENV } from '@/aplus/envKeyReport';
import { prepareMcpCallerGrantPipe } from '@/aplus/mcpCallerGrantPipe';
import { fetchAplusMcpServerNames } from '@/aplus/fetchAplusMcpServers';
import { detectResumeSupport } from '@/resume/localHappyAgentAuth';
import { decodeBase64, decrypt, encodeBase64, encrypt } from '@/api/encryption';
import {
  DIFFICULTY_ROUTING_MAX_INPUT_CHARS,
  DIFFICULTY_ROUTING_MAX_INPUT_TOKENS,
  DIFFICULTY_ROUTING_POLICY_VERSION,
} from '@/difficultyRouting';
import {
  DifficultyRoutingClassifierHost,
  createDifficultyRoutingHostKey,
  type DifficultyRoutingRelayRequest,
} from './difficultyRoutingClassifierHost';
import {
  resolveInheritedSpawnEnvironment,
  resolveRegularSpawnAgentArgs,
  resolveTmuxSpawnAgentCommand,
  shouldFilterSpawnCredentials,
} from './spawnAgentCommand';
import { applyServerSessionSnapshot, parseServerSessionSnapshot, type ServerSessionSnapshot } from './serverSessionSnapshot';
import {
  buildReconnectSessionEnvironment,
  hasReliableResumeBaseline,
  resolveResumeBaselineSeq,
} from './reconnectSessionEnv';
import {
  decideAutomationResumePreflight,
  createLaunchReadinessGate,
  hasLiveDaemonChild,
  resolveAutomationDirectoryMatch,
  shareInFlight,
} from './resumeGuards';
import { decideResumeCursorPersist, withReportedProviderIdentity, type ProviderIdentity } from './resumeCursorPersistence';
import { createSessionRetention, retentionProtects } from './sessionRetention';
import { readStaleRuntimeRestartConfig, sweepStaleRuntimeSessions } from './staleRuntimeSessionRestart';
import { stageInitialPromptEnvironment } from '@/utils/initialPrompt';
import { outputFormatSeed, STRUCTURED_OUTPUT_CAPABILITY } from '@/claude/structuredOutput';
import { APP_PROFILE_CAPABILITY, appProfileSeed } from '@/claude/appProfile';
import { appWarmSeed } from '@/claude/appWarm';
import { appWarmLaunchPipe, createAppWarmTurnGrants, newAppWarmLaunchToken } from './appWarmTurnGrants';
import {
  removeDeferredContinuationContextFile,
  stageDeferredContinuationContext,
  sweepOrphanDeferredContinuationContextFiles,
} from '@/utils/deferredContinuationContext';
import {
  loadSandboxDependencyChecks,
  reportSandboxDependencyPreflight,
  reportSandboxExecutionPreflight,
} from '@/sandbox/dependencyPreflight';
import { startLogHousekeeping } from '@/ui/logHousekeepingRunner';
import {
  readDaemonSessionIdleReaperConfig,
  runDaemonSessionIdleReaperTick,
  readIdleStopGuardConfig,
  evaluateIdleStopGuard,
  evaluateBusyOnlyStopGuard,
  isIdleReaperIdleStop,
  resolveStopSessionMode,
  restoreSessionStartTimes,
  readEmptySessionReaperMs,
  sweepEmptySessions,
  sweepZombieSessions,
  type StopSessionContext,
  type StopSessionResult,
} from './sessionIdleReaper';
import { machineIdentityMetadataUpdate } from './machineIdentityMetadata';
import { listMachineIdTwins } from './machineIdTwins';
import { agentBrowserMachineCapability, agentBrowserMetadataUpdate, browserTaskLineage, browserTaskSpawnSeed, createBrowserTaskSessionBroker, spawnResumedWithBrowserTaskRegistration, startBrowserTaskReconciliation, type BrowserTaskRegistration, type BrowserTaskSessionBroker } from './browserTaskBroker';
import { forgetInheritedPersonalBrowserEnv, readPersonalBrowserRuntime, watchPersonalBrowserRuntime } from './personalBrowserRuntime';
import { checkDesktopBrowserLoginSocket, createDesktopBrowserLoginClient, desktopBrowserLoginDescriptor, type DesktopBrowserLoginDescriptor } from '@/browserRuntime/desktopBrowserLogin';
import { brokerRequest, createNativeBrokerRequest, type NativeBrokerRequestOptions } from '@/browserRuntime/brokerGrantSource';
import { createHeldBrowserAttentions, findBrowserAttentionSession, startBrowserAttentionWatcher, type HeldBrowserAttention } from './browserAttentionDelivery';
import {
  createProcFs,
  createProcProcessProbe,
  stopSessionWithVerifiedExit,
} from './sessionExitVerification';
import {
  resolveOrphanAdoption,
  collectStartupOrphans,
  resolveTrackedPidOwner,
  resolveRecoveredPendingPromotion,
  decideRecoveredPendingWebhook,
  classifyRecoveredTrackedProcess,
} from './orphanAdoption';
import {
  hydrateRecoveredSessionFromPersisted,
  hydrateTrackedSessionFromPersisted,
  mergeTrackedSessionWebhook,
} from './persistedSessionHydration';
import { resolveManagedRuntimeIdentity, managedProvisioningPath } from './managedRuntimeIdentity';
import { createDaemonSessionStateHandler } from './daemonSessionState';
import { acquireManagedWriterLock } from './managedWriterLock';
import {
    inspectManagedDaemonStateLayout,
    managedDaemonStateDir,
} from './managedDaemonStateLayout';
import { createManagedReceiptStore } from './managedReceiptStore';
import { createByosOfflineReceiveWiring } from '@/daemon/byosOfflineReceiveWiring';
import { createManagedRpcHandlers, type ManagedChildExitNote, type ManagedRpcHandlers, type ManagedRuntimeFacts } from './managedRpcHandlers';
import { createManagedAiAuthStore } from '@/managed/managedAiAuthStore';
import {
  decideManagedStopRoute,
  launchManagedSpawn,
  stopManagedGeneration,
} from './managedSpawnLaunch';
import { createManagedLaunchRegistry } from './launch/managedLaunchRegistry';
import { createManagedReportAuthority } from './launch/managedReportCredential';
import { createManagedReportVerifier } from './launch/verifyManagedReport';
import { teardownManagedRuntime as runManagedTeardown } from './managedTeardown';
import { createAutomationStore } from './automations/automationStore';
import { rebaseAutomationsOnLaunch } from './automations/automationDomain';
import { runAutomationTick } from './automations/automationTick';
import { createLessonHostSupervisor } from '@/memory/lessonHostSupervisor';
import { applyLessonLaunchEnvironment } from '@/memory/lessonLaunchEnvironment';
import {
  createLessonReviewOutcomeStore,
  lessonReviewOutcomePath,
  lessonSettingsPath,
} from '@/memory/lessonSettingsStore';
import { createLessonGrantVerifier, lessonGrantAudience, type LessonGrantVerifier } from '@/memory/lessonGrantVerifier';
import { fetchLessonGrantPublicKey, requestLessonSnapshotGrant } from '@/memory/lessonHostRuntime';
import { createAutomationTickRunner } from './automations/automationTickRunner';
import {
  resumeAutomationRunnersAfterFailedHandoff,
} from './daemonHandoffAutomationGate';
import { runAutomationScript } from './automations/runAutomationScript';
import { queryGithubPullRequestFiles, queryGithubPullRequests } from './automations/queryGithubPullRequests';
import { queryGithubIssues } from './automations/queryGithubIssues';
import { ensureAgentTaskReviewObjects } from './automations/agentTaskReviewObjects';
import {
  isGithubTriggerWorktreeDirectoryInUse,
  prepareGithubTriggerWorktree,
  removeGithubTriggerWorktree,
} from './automations/githubTriggerWorktree';
import { createGithubArtifactReclaimer } from './automations/githubWorktreeArtifactReclaim';
import { pruneGithubWorktreeArchives, restoreArchivedGithubWorktreeChanges } from './automations/githubWorktreeArchive';
import {
  createGithubWorktreeTombstoneStore,
  readWorktreeHead,
  rememberGithubWorktreeRemoval,
  sweepRestoredGithubWorktrees,
} from './automations/githubWorktreeTombstones';
import {
  createGithubIssueProgressMarker,
  removeGithubIssueProgressMarker,
  resolveGithubIssueProgressMarkerIdentity,
} from './automations/githubIssueProgressMarker';
import {
  dispatchAutomationAgentTask,
  maintainAutomationAgentTaskLease,
} from './automations/automationAgentTaskBridge';
import {
  loadOrCreateMachineAutomationKey,
  updateMachineAutomationKeyRegistration,
} from './automations/machineAutomationKey';
import {
  createServerAutomationCache,
  trustedSessionFollowupPayload,
  trustedServerAutomationPayload,
} from './automations/serverAutomationCache';
import { createServerAutomationRuntimeStore } from './automations/serverAutomationRuntimeStore';
import { createAutomationDeliveryCoordinator, type AutomationDeliveryOutcome, type AutomationDeliveryRequest } from './automations/automationDelivery';
import { createAutomationDeliveryStore } from './automations/automationDeliveryStore';
import { createUsageLimitHolds } from './automations/usageLimitHolds';
import { readLiveOauthAccount } from '@/claude/aiAuthObservation';
import { fetchAutomationProjectEnvironment } from './automations/automationProjectEnvironment';
import {
  runServerAutomationTick,
  type ServerAutomationExecutorInput,
} from './automations/serverAutomationExecutor';
import {
  createSessionFollowupSyncState,
  runSessionFollowupTick,
  type EncryptedFollowupMessage,
} from './automations/sessionFollowupRunner';
import {
  exchangeAutomationMcpCallerGrant,
  linkAutomationProjectSession,
  linkSpawnedProjectSession,
  type AutomationMcpSpawnContext,
} from './automations/automationMcpCallerGrant';
import { preflightAutomationConnectors } from './automations/automationConnectorPreflight';
import { resolveScriptRuntimeImage, scriptRuntimeReadiness } from './automations/scriptRuntimeReadiness';
import { createScriptRuntimeSupervisor } from './automations/scriptRuntimeSupervisor';
import { resolveDaemonAllowedRoot, resolveDaemonApprovedRoots } from '@/modules/common/resolveAllowedRoot';
import { getProcessStartedAt } from '@/utils/processStartTime';
import { waitForSessionWebhook } from './spawnWebhookWait';
import { persistExplicitStep } from '@/orchestrator/state/persistExplicitStep';
import { materializeSpawnBootstrapFiles } from './materializeSpawnBootstrapFiles';
import tweetnacl from 'tweetnacl';
import {
  injectMcpCallerGrant,
  McpCallerGrantEnvelopeConsumer,
  prepareMcpChildEnvironment,
  resolveResumeMcpGrantSource,
} from './mcpCallerGrantEnvelope';
import { AgentPlanGrantEnvelopeConsumer, agentPlanCapabilityForPlatform, prepareAgentPlanLaunch } from './agentPlanGrantEnvelope';
import { agentPlanThreadsDir, isAgentPlanThread } from '@/launcher/agentPlanThreads';
import { createSetupTokenBindingVerifier, readTrustedStudioOrigin } from './setupTokenBindingProof';
import { createClaudeSwapSupervisor } from './claudeSwapSupervisor';
import { createNodeAiCredentialRuntime, runAiCredentialCommand } from './aiCredentialRuntime';
import { confirmAttachmentLogin } from './chatAttachmentLogin';
import { createRequire as createAttachmentRequire } from 'node:module';
import { hasActiveClaudeUse } from './personalProbeScheduler';
import { resolveReconnectableSession, type ReconnectableHappySession } from '@/resume/resolveHappySession';
import { claudeCheckSession } from '@/claude/utils/claudeCheckSession';
import { CodexAppServerClient } from '@/codex/codexAppServerClient';
import {
  classifyRecoveryLookupError,
  decideUntrackedSessionRecovery,
} from './sessionRecovery';
import {
  ADDITIONAL_DIRECTORIES_CAPABILITY,
  prepareAdditionalDirectories,
  reapplyAdditionalDirectoriesOnResume,
} from './additionalDirectories';
import { mergeAdditionalDirectoriesIntoSandboxEnvironment, readAdditionalDirectoriesEnvironment, replaceApprovedWriteRootsInEnvironment } from '@/utils/additionalDirectoriesEnv';
import { resolveSandboxTrustFloor } from '@/sandbox/config';
import { createAutomationContextWorkspace } from './automations/automationContextWorkspace';
import { manualLaunchRefusal } from './manualLaunchRefusal';
import { createAutomationContextHost, prepareAutomationContextTick } from './automations/automationContextHost';
import { createAutomationContextReferenceReader } from './automations/automationContextReference';
import { createAutomationQuestionWorker, withAutomationQuestionWorker } from './automations/automationQuestionWorker';
import { createFilesystemWriteAdmission, createSubprocessWriteAdmission, createLegacyDispatchAdmission, canonicalWorkspaceAdmissionRoots } from '@/utils/workspaceTurnAdmission';
import { observeWorkspaceContextChild, WORKSPACE_CONTEXT_CONTROL_ENV } from '@/utils/workspaceContextControl';
import { probeProcessGroup } from './managedProcessGroup';
import { createAutomationContextLaunchJournal } from './automations/automationContextLaunchJournal';
import type { AutomationContextLaunchRequest } from './automations/automationContextLaunch';
import { createAutomationContextAuthorizer, createAutomationContextTransport } from './automations/automationContextTransport';
import { readClaudeTranscriptBranch, restoreMissingManagedWorktree } from './missingWorktreeRestore';
import { getProjectPath } from '@/claude/utils/path';
import { CHANNEL_SUPPORT_CAPABILITY } from '@/channel/channelSupportCapability';
import {
  channelHostDirectories,
  createChannelHostSupervisor,
  resolveChannelHostEntry,
  spawnChannelHostChild,
  type ChannelHostSupervisor,
} from '@/channelHost/channelHostSupervisor';
import { channelChatProcessState, createChannelHostSessions, isChannelChatMetadata } from '@/channelHost/channelHostSessions';
import {
  injectCheckpointSpawnContext,
  readCheckpointSpawnContext,
} from '@/checkpoint/checkpointSpawnContext';
import {
  createCheckpointRpcHandlers,
  type CheckpointRpcSessionAuthority,
} from '@/checkpoint/checkpointRpc';
import { createCheckpointEventPublisher } from '@/checkpoint/checkpointEventPublisher';
import { resolveCheckpointSessionAuthority } from './checkpointSessionAuthority';
import { createCheckpointRestartQueue, restartCheckpointProtectedSession } from './checkpointProtectedRestart';
import { createRequestEnvironmentMemory } from './requestEnvironmentMemory';
import { stopServerProcess } from './stopServer';
import { AutonomousQualityGateRunStore } from './autonomousQualityGateStore';
import { AutonomousQualityGateDaemonRegistry } from './autonomousQualityGateRegistry';
import {
  mergeCumulativeRuntimeCounter,
  runtimeReportBelongsToTrackedProcess,
  shouldAcceptSessionRuntimeReport,
} from './sessionRuntimeCounters';
import { captureAutonomousWorktreeFingerprint } from './autonomousQualityGateFingerprint';
import { runAutonomousQualityGatePhase } from './autonomousQualityGateRunner';
import { sendAutonomousQualityGateRepair } from './autonomousQualityGateMessageSender';
import { createAutonomousQualityGateRpcHandlers } from './autonomousQualityGateRpc';
import { resolveManagedFilesystemFacts } from '@/managed/managedRuntimeFacts';
import { readManagedRestoreState } from '@/managed/managedRestoreState';
import { resolveManagedVolumeBinding } from '@/managed/managedVolumeBinding';
import {
    observeManagedVolume,
    readFsUuidForDevice,
    readMountinfoText,
} from '@/managed/managedRuntimeObserver';
import { verifyOpenPathDevice } from '@/managed/managedRuntimeDurability';
import { MANAGED_PROJECT_ROOT } from './managedRuntimeIdentity';
import { createManagedSupervisorReadiness } from './managedSupervisorReadiness';
import { readManagedLauncherBinding } from './launch/managedLauncherBinding';
import {
  readManagedDaemonCredential,
  replaceManagedDaemonCredential,
} from './managedDaemonCredential';
import { readManagedCredentialAction } from './managedCredentialWatch';
import { enforceLeaseRenewal } from './managedGenerationRearm';
import { systemMonotonicNow } from '@/launcher/supervisor';
import { createLauncherClient, createUnixSocketRequest } from './launch/launcherClient';
import { defaultProvisioningDeps } from './managedRuntimeIdentity';
import {
  MACHINE_RUN_MAX_OUTPUT_BYTES,
  MACHINE_RUN_MAX_TIMEOUT_MS,
} from '@/modules/common/typedMachineRun';
import { machineRunCapabilitySupported, TRUSTED_MACHINE_RUN_PROFILE_REGISTRY } from '@/modules/common/machineRunProfile';
import { hostManagedMachineTools } from '@/modules/common/moaiMachineRunProfiles';
import { toolPolicyMachineCapability, toolPolicyMetadataUpdate } from '@/toolPolicy/claudeHook';
import { orgRequirementsMachineCapability, orgRequirementsMetadataUpdate, orgScopeHintEnvironment } from '@/orgRequirements/gate';
import { createOrgRequirementsStore } from '@/orgRequirements/store';
import { createOrgRequirementsAuditLog } from '@/orgRequirements/audit';

/** Shell-escape a string for safe interpolation into tmux commands. */
function shellescape(s: string): string {
    return "'" + s.replace(/'/g, "'\\''") + "'";
}

// Prepare initial metadata
// Suffix host with `-dev` for the HAPPY_VARIANT=dev variant so the dev daemon
// is visually distinct from the stable one in the machine list (they otherwise
// share the same hostname and look identical).
const hostSuffix = process.env.HAPPY_VARIANT === 'dev' ? '-dev' : '';
export const initialMachineMetadata: MachineMetadata = {
  host: os.hostname() + hostSuffix,
  platform: os.platform(),
  happyCliVersion: packageJson.version,
  homeDir: os.homedir(),
  happyHomeDir: configuration.happyHomeDir,
  happyLibDir: projectPath(),
  resumeSupport: { ...detectResumeSupport(), rpcAvailable: true },
  automationSupport: {
    rpcAvailable: true,
    sessionFollowup: true,
    protocolVersion: AUTOMATION_PROTOCOL_VERSION,
  },
  additionalDirectories: ADDITIONAL_DIRECTORIES_CAPABILITY,
  channelSupport: CHANNEL_SUPPORT_CAPABILITY,
  aiAuthSelection: AI_AUTH_SELECTION_CAPABILITY,
  ...(agentPlanCapabilityForPlatform(process.platform) ? { agentPlan: agentPlanCapabilityForPlatform(process.platform) } : {}),
  ...(configuration.machineControl === 'strict' ? {} : { spawnSessionKey: SPAWN_SESSION_KEY_CAPABILITY }),
  appProfile: APP_PROFILE_CAPABILITY,
  structuredOutput: STRUCTURED_OUTPUT_CAPABILITY,
  writeFileAttempt: WRITE_FILE_ATTEMPT_CAPABILITY,
  listFilesPage: LIST_FILES_PAGE_CAPABILITY,
  fixedReadRpcs: FIXED_READ_RPCS_CAPABILITY,
  permissionGrants: BASH_PREFIX_MATCHER_CAPABILITY,
  machineRun: {
    protocolVersion: 1,
    // The machine-scope handler installs the managed write policy (apiMachine).
    supported: machineRunCapabilitySupported(TRUSTED_MACHINE_RUN_PROFILE_REGISTRY, process.platform, true, hostManagedMachineTools(configuration.happyHomeDir)),
    shell: false,
    stdin: 'none',
    maxTimeoutMs: MACHINE_RUN_MAX_TIMEOUT_MS,
    maxOutputLimitBytes: MACHINE_RUN_MAX_OUTPUT_BYTES,
  },
  rpcBinding: RPC_BINDING_CAPABILITY,
  sealedSpawnEnv: SEALED_SPAWN_ENV_CAPABILITY,
  worktreeOps: WORKTREE_OPS_CAPABILITY,
  projectPurge: PROJECT_PURGE_CAPABILITY,
  workspaceSync: WORKSPACE_SYNC_CAPABILITY,
  ...(agentBrowserMachineCapability() ? { agentBrowser: agentBrowserMachineCapability() } : {}),
  ...(toolPolicyMachineCapability(process.env) ? { toolPolicy: toolPolicyMachineCapability(process.env) } : {}),
  ...(orgRequirementsMachineCapability(process.env) ? { orgRequirements: orgRequirementsMachineCapability(process.env) } : {}),
};

// Agent children import the base metadata to register their existing machine.
// Discovering every provider here used to launch four synchronous PowerShell
// processes on Windows for every new conversation, before its first log line.
// Only the daemon publishes and refreshes the machine-wide tool inventory.
export function createDaemonMachineMetadata(): MachineMetadata {
  return { ...initialMachineMetadata, cliAvailability: detectCLIAvailability() };
}

/**
 * The host owns this call's deadline and passes its own signal: recomputing one here from
 * `request.deadlineAt` would read an absolute instant produced on another machine, and a v2
 * request has no such field at all. The body echoes the negotiated contract so the server can
 * refuse a signed v2 grant presented as v1.
 */
async function authorizeDifficultyRoutingRequest(request: DifficultyRoutingRelayRequest, signal: AbortSignal): Promise<boolean> {
  try {
    const response = await fetch(`${resolveAplusDifficultyRoutingOrigin()}/api/me/difficulty-routing/validate-grant`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Happy-Client': `cli-coding-session/${configuration.currentCliVersion}`,
      },
      body: JSON.stringify({
        signedGrant: request.signedGrant,
        requestId: request.requestId,
        sourceMachineId: request.sourceMachineId,
        hostMachineId: request.hostMachineId,
        hostProcessKeyId: request.hostProcessKeyId,
        policyRevision: request.policyRevision,
        ...(request.timingVersion === 2 ? { timingVersion: 2 as const, remainingMs: request.remainingMs } : {}),
      }),
      signal,
    });
    if (!response.ok) return false;
    const body = await response.json().catch(() => null) as { ok?: unknown } | null;
    return body?.ok === true;
  } catch {
    return false;
  }
}

/**
 * `unavailable` is deliberately distinct from `disabled`: a deployment that
 * does not serve this A+ route at all (no `HAPPY_APLUS_MCP_CONFIG_URL`, so the
 * origin falls back to the web app) answers 404 forever, and the poll below
 * must be able to tell that apart from an org that simply has not elected this
 * machine. Only the first deserves backoff.
 */
type DifficultyRoutingHostElection = 'enabled' | 'disabled' | 'unavailable';

async function readDifficultyRoutingHostElection(input: {
  machineId: string;
  hostProcessKeyId: string;
  token: string;
}): Promise<DifficultyRoutingHostElection> {
  try {
    const response = await fetch(`${resolveAplusDifficultyRoutingOrigin()}/api/me/difficulty-routing/host-election`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${input.token}`,
        'Content-Type': 'application/json',
        'X-Happy-Client': `cli-coding-session/${configuration.currentCliVersion}`,
      },
      body: JSON.stringify({
        machineId: input.machineId,
        hostProcessKeyId: input.hostProcessKeyId,
      }),
      signal: AbortSignal.timeout(2_000),
    });
    if (!response.ok) return 'unavailable';
    const body = await response.json().catch(() => null) as { ok?: unknown; enabled?: unknown } | null;
    if (body?.ok !== true) return 'unavailable';
    return body.enabled === true ? 'enabled' : 'disabled';
  } catch {
    return 'unavailable';
  }
}

export const DIFFICULTY_ROUTING_ELECTION_POLL_MS = 15_000;
const DIFFICULTY_ROUTING_ELECTION_MAX_POLL_MS = 15 * 60_000;
// 서버 자동화 tick 이 이 시간을 넘기면 멈춘 것으로 보고 버린다 (정상 tick 은 1분 안에 끝난다).
const SERVER_AUTOMATION_TICK_STALL_MS = 10 * 60_000;
/** F8: how long new sessions are told the daemon is restarting while it moves to a new company key. */
const COMPANY_KEY_RESEED_RESTART_MS = 2 * 60_000;
/** How long dist/index.mjs may stay missing before the install counts as removed; an install rewrites it in seconds. */
const BUNDLE_REMOVAL_GRACE_MS = 2 * 60_000;

/**
 * Doubling delay while the route stays unreachable, capped at 15 minutes. A
 * daemon pointed at a deployment without the route issues a handful of
 * requests an hour instead of 240, and still notices within 15 minutes when
 * the route comes back.
 */
export function nextDifficultyRoutingElectionDelayMs(consecutiveFailures: number): number {
  if (consecutiveFailures <= 0) return DIFFICULTY_ROUTING_ELECTION_POLL_MS;
  return Math.min(
    DIFFICULTY_ROUTING_ELECTION_POLL_MS * 2 ** consecutiveFailures,
    DIFFICULTY_ROUTING_ELECTION_MAX_POLL_MS,
  );
}

export function startDifficultyRoutingElectionPoll(input: {
  host: DifficultyRoutingClassifierHost;
  machineId: string;
  hostProcessKeyId: string;
  token: string;
}): () => void {
  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let consecutiveFailures = 0;
  const refresh = async () => {
    const election = await readDifficultyRoutingHostElection({
      machineId: input.machineId,
      hostProcessKeyId: input.hostProcessKeyId,
      token: input.token,
    });
    if (disposed) return;
    consecutiveFailures = election === 'unavailable' ? consecutiveFailures + 1 : 0;
    input.host.setEnabled(election === 'enabled');
    timer = setTimeout(() => { void refresh(); }, nextDifficultyRoutingElectionDelayMs(consecutiveFailures));
    timer.unref?.();
  };
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    if (timer) clearTimeout(timer);
    timer = null;
    process.off('exit', dispose);
    input.host.setEnabled(false);
  };
  void refresh();
  process.once('exit', dispose);
  return dispose;
}

function resolveAplusDifficultyRoutingOrigin(): string {
  const configured = process.env.HAPPY_APLUS_MCP_CONFIG_URL;
  if (configured) {
    try {
      return new URL(configured).origin;
    } catch {
      // Fall through to the configured web app URL.
    }
  }
  return configuration.webappUrl;
}

/**
 * The advertised difficulty-routing block must come from THIS run, not from
 * whatever the server still has stored. `createDifficultyRoutingHostKey()`
 * mints a fresh box keypair on every daemon start and `POST /v1/machines`
 * leaves an already-registered machine's metadata untouched, so spreading the
 * stored block here would republish the previous run's hostProcessKeyId and
 * hostProcessPublicKey forever — clients would keep sealing relay requests to
 * a public key whose secret key died with the previous process. Everything
 * outside the block is still the server's to keep.
 */
export function buildDifficultyRoutingMetadataUpdate(input: {
  stored: MachineMetadata | null;
  baseMetadata: MachineMetadata;
  ready: boolean;
}): MachineMetadata {
  return {
    ...(input.stored ?? input.baseMetadata),
    difficultyRouting: {
      ...input.baseMetadata.difficultyRouting!,
      ready: input.ready,
    },
  };
}

function startDifficultyRoutingMetadataPoll(input: {
  apiMachine: { updateMachineMetadata(handler: (metadata: MachineMetadata | null) => MachineMetadata): Promise<void> };
  host: DifficultyRoutingClassifierHost;
  baseMetadata: MachineMetadata;
}): void {
  let disposed = false;
  let lastReady: boolean | null = null;
  const refresh = async () => {
    const ready = input.host.capability().ready;
    if (disposed || ready === lastReady) return;
    lastReady = ready;
    try {
      await input.apiMachine.updateMachineMetadata((metadata) => buildDifficultyRoutingMetadataUpdate({
        stored: metadata,
        baseMetadata: input.baseMetadata,
        ready,
      }));
    } catch {
      lastReady = null;
    }
  };
  void refresh();
  const timer = setInterval(() => { void refresh(); }, 5_000);
  timer.unref?.();
  process.once('exit', () => {
    disposed = true;
    clearInterval(timer);
  });
}

/**
 * Whether this daemon runs script automations.
 *
 * Managed runtimes do not. The script worker prepares and recovers its own
 * Docker containers and ticks on its own schedule, none of which goes through
 * `spawnSession` — so the lease, epoch and budget checks that admit a managed
 * run never see that work. The decision gates the whole initialisation rather
 * than the tick, which is what keeps `prepare` and `recover` from running and
 * leaves the automation protocol advertised at its legacy version.
 *
 * BYOS runs it by default: an unset flag counts as on, so chat automations work
 * without extra setup. Any other value (`0`, `false`, ...) opts out.
 */
export function shouldRunScriptAutomations(input: {
    managedRuntimeActive: boolean;
    enabled: string | undefined;
}): boolean {
    if (input.managedRuntimeActive) return false;
    return input.enabled === undefined || input.enabled === '1';
}

/**
 * The account the script automation worker runs for. A protected daemon holds
 * a device credential, not an account token, so the account profile route
 * refuses it; its execution binding names the account that credential is
 * issued for, which every renewal and the machine's script listing that
 * follows the preflight check on the server. Other daemons read the profile.
 */
export async function scriptAutomationAccountId(input: {
    workMachineAccountId: string | null;
    readProfile: () => Promise<unknown>;
}): Promise<string> {
    if (input.workMachineAccountId) return input.workMachineAccountId;
    const profile = await input.readProfile() as { id?: unknown };
    if (typeof profile.id !== 'string' || !profile.id) throw new Error('SCRIPT_ACCOUNT_UNAVAILABLE');
    return profile.id;
}

export async function startDaemon(): Promise<void> {
  if (process.platform === 'win32') enableDaemonAclWorker();
  // Host bootstrap belongs to this incarnation, never to spawned agent children.
  const writeScopeHostEnvironment = Object.fromEntries(Object.entries(process.env)
    .filter(([key]) => key.startsWith('HAPPY_WRITE_SCOPE_HOST_')));
  // Direct `daemon start-sync` must not retain a disposable caller worktree.
  process.chdir(os.homedir());
  const daemonMachineMetadata = createDaemonMachineMetadata();

  // The daemon can be auto-(re)started by any happy CLI child — including a
  // resumed/forked session that carries HAPPY_RECONNECT_*/HAPPY_FORK* in its
  // environment. Those variables are per-spawn instructions, not daemon
  // state; if they survive here they leak into every child we spawn and all
  // new sessions reconnect to one poisoned session (2026-07-19 incident).
  const daemonEnvironment = sanitizeChildEnv(process.env);
  for (const key of Object.keys(process.env)) {
    if (!(key in daemonEnvironment)) {
      logger.debug(`[DAEMON RUN] Scrubbing inherited session lineage env: ${key}`);
      delete process.env[key];
    }
  }
  if (forgetInheritedPersonalBrowserEnv(process.env)) {
    logger.debug('[DAEMON RUN] Forgot the personal browser runtime environment inherited from a previous daemon or session');
  }

  // 이 머신이 샌드박스를 쓸 수 있는지 기동 시점에 한 번 확인한다. checkDependencies()
  // 는 원래 initialize() 안에서만 불려서, 의존성이 빠진 머신은 AgentTask 워커가 실제로
  // 뜰 때까지 그 사실을 몰랐다 — 증상은 몇 분 뒤 네트워크 호출 실패로 나타나 원인과
  // 멀리 떨어졌다(2026-08-28: socat 부재).
  await loadSandboxDependencyChecks().catch(() => {});
  reportSandboxDependencyPreflight();

  // 의존성이 다 있어도 비특권 컨테이너에서는 감싼 자식이 namespace 생성에서 죽는다
  // (2026-09-10 기본 Docker 프로브). 격리가 필수인 머신에서만, 실제로 감싼 명령을
  // 한 번 돌려 그 사실을 기동 로그에 남긴다 — 활성화 판단의 근거다. 진단이므로
  // 실패해도 데몬 기동을 막지 않는다.
  void reportSandboxExecutionPreflight();

  // We don't have cleanup function at the time of server construction
  // Control flow is:
  // 1. Create promise that will resolve when shutdown is requested
  // 2. Setup signal handlers to resolve this promise with the source of the shutdown
  // 3. Once our setup is complete - if all goes well - we await this promise
  // 4. When it resolves we can cleanup and exit
  //
  // In case the setup malfunctions - our signal handlers will not properly
  // shut down. We will force exit the process with code 1.
  let startupShutdownFallback: ReturnType<typeof setTimeout> | undefined;
  let shutdownCleanupStarted = false;
  let requestShutdown: (source: 'happy-app' | 'happy-cli' | 'os-signal' | 'exception', errorMessage?: string) => void;
  let resolvesWhenShutdownRequested = new Promise<({ source: 'happy-app' | 'happy-cli' | 'os-signal' | 'exception', errorMessage?: string })>((resolve) => {
    requestShutdown = (source, errorMessage) => {
      logger.debug(`[DAEMON RUN] Requesting shutdown (source: ${source}, errorMessage: ${errorMessage})`);

      // Fallback - in case startup malfunctions - we will force exit the process with code 1
      if (!shutdownCleanupStarted && !startupShutdownFallback) startupShutdownFallback = setTimeout(async () => {
        logger.debug('[DAEMON RUN] Startup malfunctioned, forcing exit with code 1');

        // Give time for logs to be flushed
        await new Promise(resolve => setTimeout(resolve, 100))

        if (!shutdownCleanupStarted) process.exit(1);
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

  // aplus codexcli-daemon-restart-drain R20: SIGHUP is a self-completing restart on POSIX
  // (Windows has no SIGHUP, and Node's signal send there is an immediate kill).
  let onSighup: () => void = () => logger.debug('[DAEMON RUN] SIGHUP before the restart drain exists; ignored');
  if (process.platform !== 'win32') {
    process.on('SIGHUP', () => {
      logger.debug('[DAEMON RUN] Received SIGHUP');
      onSighup();
    });
  }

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

  const requestedCandidateId = readStandaloneCandidateId(process.env);
  const previousCandidateState = await readDaemonState();
  const candidateIdentityApplies = Boolean(requestedCandidateId || previousCandidateState?.windowsCandidateId);
  const previousCandidatePresence = candidateIdentityApplies && previousCandidateState
    ? await inspectStandaloneCandidatePresence(configuration.happyHomeDir, process.env, previousCandidateState) : 'gone';
  assertStandaloneCandidateIdentity(requestedCandidateId, previousCandidateState, previousCandidatePresence);
  const startupDisposition = await prepareDaemonStartup({
    previousDaemonGone: candidateIdentityApplies && previousCandidatePresence === 'gone',
    preflightCandidate: preflightDaemonControlServer,
    runningVersionMatches: isDaemonRunningCurrentlyInstalledHappyVersion,
    stopRunningDaemon: async () => {
      // TODO: This hand-rolled self-restart path is awkward to reason about and awkward to test.
      // We should probably migrate this daemon to native system service management
      // (launchd/systemd, similar to OpenClaw's model), so startup/start-at-login and upgrades
      // are owned by the OS instead of by the daemon trying to replace itself in-process.
      logger.debug('[DAEMON RUN] Daemon version mismatch detected, restarting daemon with current CLI version');
      // Snapshot before the stop: the daemon we're about to stop runs its own
      // shutdown code, and older ones delete the state file outright — with it
      // goes the only record of the live sessions we're inheriting.
      const before = await readDaemonState();
      // R5: drain the old daemon (sessions survive) rather than cutting it; this start-sync is
      // detached, so nobody waits on the grace. An old daemon gets the 15 s /stop rule.
      await stopDaemon({ intent: 'restart', reason: 'version-mismatch' });
      const restored = resolveStatePreservation({ before, after: await readDaemonState() });
      if (restored) {
        writeDaemonState(restored);
        logger.debug(
          `[DAEMON RUN] Previous daemon removed its state file on stop; restored ${restored.trackedSessions?.length ?? 0} session record(s) for recovery`,
        );
      }
    },
  });
  if (startupDisposition === 'already-running') {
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

  let stopLogHousekeeping: () => void = () => undefined;
  let stopClaudeSwapSupervisor: () => void = () => undefined;
  let standaloneWindows: Awaited<ReturnType<typeof createStandaloneWindowsRuntime>>;
  let residentModules: ReturnType<typeof startResidentModuleHost> | undefined;
  let stopUsageRecovery: () => Promise<void> = async () => undefined;
  let stopWorkMachineCredential = () => {};
  let scriptRuntime: ReturnType<typeof createScriptRuntimeSupervisor> | undefined;
  const stopScriptWorker = () => scriptRuntime?.stop().catch((error) =>
    logger.debug('[script-automations] Shutdown report remains in outbox', error));
  let stopBrowserAttention: () => Promise<void> = async () => undefined;
  try {
    // npm 12 blocks install scripts it was not told to allow, so a plain
    // `npm i -g` can leave the postinstall artifacts behind. Restore them before
    // any RPC (ripgrep, terminal) can need them. Never throws.
    await healInstallArtifacts();

    // Start caffeinate
    const caffeinateStarted = startCaffeinate();
    if (caffeinateStarted) {
      logger.debug('[DAEMON RUN] Sleep prevention enabled');
    }

    /*
     * ── Which kind of machine this is, decided before any authentication ──
     *
     * The ordinary path authenticates a **person**: with no credential on disk
     * it opens an interactive flow, and it invents a machine id with
     * `randomUUID()`. Neither is right in a cloud runtime — there is nobody at a
     * terminal, and the parent already registered this runtime's Machine and
     * holds its id. A daemon that generated its own would publish readiness on
     * an address nobody is listening on.
     *
     * So the marker is read first and the branch is taken here. It has to be
     * *before* the auth call rather than after it: after, a managed runtime
     * whose credential was missing would already have run the person's flow.
     */
    const managedMarkerPath = managedProvisioningPath();
    const managedIdentity = resolveManagedRuntimeIdentity(managedMarkerPath);
    if (managedIdentity.status === 'refused') {
      // Two different refusals share this branch: a marker that exists and
      // cannot be trusted, and — on Linux with no marker at all — a path where
      // one could be planted (`absenceRefusal`). The detail names which
      // component refused, and without it a BYOS operator is told about a
      // marker that is not there.
      throw new Error(
        `[managed] runtime identity refused (${managedIdentity.reason}`
        + `${managedIdentity.detail ? `: ${managedIdentity.detail}` : ''}); refusing to start`,
      );
    }
    const managedCredential = managedIdentity.status === 'active'
      ? readManagedDaemonCredential({
        stateDir: managedIdentity.identity.stateDir,
        // The marker says which Machine this runtime is; the credential is
        // compared against it rather than believed.
        expectedMachineId: managedIdentity.identity.happyMachineId,
        now: Date.now(),
        deps: defaultProvisioningDeps,
      })
      : null;
    if (managedCredential && !managedCredential.ok) {
      // Never a fallback. "No managed credential" must not become "authenticate
      // as a person instead", which ends with a cloud runtime holding an
      // account bearer that reaches every session on that account.
      throw new Error(
        `[managed] daemon credential unusable (${managedCredential.reason}); refusing to start`,
      );
    }

    // Key material written before owner-only modes existed stays readable by
    // other local accounts until something rewrites it. A managed runtime owns
    // its state layout and checks its modes itself, so only BYOS is repaired.
    if (!managedCredential?.ok) hardenHappyHomePermissions();

    const executionBinding = managedCredential?.ok ? null : await readWorkMachineExecutionBinding(configuration.happyHomeDir);
    const workMachine = executionBinding && await (async () => {
      if (process.platform !== 'linux') throw new Error('Work machine execution requires a Linux Happy CLI host');
      const [local, settings] = await Promise.all([readCredentials(), readSettings({ strict: true })]);
      if (local?.encryption.type !== 'dataKey' || settings.machineId !== executionBinding.machineId
        || (configuration.machineControl === 'strict' && !local.encryption.neverEscrowed)) {
        throw new Error('Work machine execution does not match this local machine and data key');
      }
      const device = await openWorkMachineCredentials(configuration.happyHomeDir, configuration.serverUrl, executionBinding);
      const initial = await device.renew();
      return {
        device, initial, authSetup: {
          credentials: { token: initial.token, encryption: local.encryption },
          // The server copies of the machine key a handoff cleared are wrapped to it (getOrCreateMachine).
          machineId: executionBinding.machineId, serverPublicKey: settings.serverPublicKey ?? null,
        },
      };
    })();

    // Ensure auth and machine registration BEFORE anything else
    const authSetup = managedCredential?.ok
      ? {
        credentials: {
          token: managedCredential.credential.token,
          encryption: {
            type: 'dataKey' as const,
            publicKey: managedCredential.credential.accountPublicKey,
            machineKey: managedCredential.credential.machineKey,
          },
        },
        machineId: managedCredential.credential.machineId,
        serverPublicKey: null,
      }
      : workMachine ? workMachine.authSetup : await authAndSetupMachineIfNeeded();
    const { machineId, serverPublicKey } = authSetup;
    const machineIdTwins = listMachineIdTwins(configuration.happyHomeDir, machineId);
    if (machineIdTwins.length > 0) {
      logger.warn(`[DAEMON RUN] ${machineIdTwins.length} other daemon home(s) next to this one share its machine id: ${machineIdTwins.map((dir) => basename(dir)).join(', ')}. A daemon started from one of them overwrites this daemon's caller-grant key (invalid-envelope).`);
    }
    // aplus-dev-studio specs/e2ee-machine-control-boundary R4 — before anything
    // can use the machine key, strict mode replaces one the server may hold,
    // and the daemon does not start when it cannot. A managed runtime
    // registers nothing and keeps the key its parent provisioned.
    const credentials = managedCredential?.ok || workMachine
      ? authSetup.credentials
      // aplus-dev-studio specs/script-automation-viewer-key R2 — agents read the viewer key from access.key.
      : await backfillViewerPublicKey(await settleMachineControl({
        mode: configuration.machineControl,
        credentials: authSetup.credentials,
        machineId,
        serverPublicKey,
        metadata: daemonMachineMetadata,
        io: createMachineControlIo({ token: authSetup.credentials.token, machineId }),
      }));
    logger.debug(`[DAEMON RUN] Auth and machine setup complete (machine control: ${managedCredential?.ok ? 'managed' : configuration.machineControl})`);

    // ── Managed runtime admission, decided before anything can accept work ──
    //
    // This runs ahead of the control server, the RPC listener and session
    // restoration on purpose. Deciding later leaves a window in which the
    // legacy spawn entry points are already reachable on a runtime that should
    // never have served them.
    //
    // Resolved exactly once: a later edit to the provisioning file cannot flip
    // a running daemon's mode. `refused` does not fall back to BYOS — a marker
    // that exists but cannot be trusted is a downgrade attempt, and reopening
    // the legacy path is the outcome it is after.
    let managedWriterLockHeld = false;
    /**
     * T07-L1b: the managed receipt learns what the daemon already knows about
     * its child — verified runtime reports (turns, idle) and the pid vanishing.
     * Assigned once the handlers exist; before that there is no receipt to tell.
     */
    let managedNoteSessionRuntime: ((sessionId: string, pid: number, report: {
      assistantTurns?: number; lastTurnEndAt?: number;
      thinking: boolean; hasOpenToolCall: boolean; pendingUserInput: boolean;
    }) => void) | null = null;
    let managedNoteChildExited: ((pid: number) => ManagedChildExitNote) | null = null;
    /**
     * The runtime's own view of itself, for a status read.
     *
     * Nothing here is cached as "ready": the mount is re-read, the completion
     * record is re-read through its trusted path, and the isolation backend is
     * asked again. A status that answered from a snapshot would keep saying
     * ready after the thing it described stopped being true.
     */
    let managedRuntimeFacts: () => ManagedRuntimeFacts | Promise<ManagedRuntimeFacts> = () => ({
      filesystem: { ok: false, reason: 'root-not-mounted' },
      restore: { status: 'pending', checkpointId: null, manifestDigest: null },
      isolation: { verified: false, backend: 'privileged-launch-supervisor' },
    });
    /**
     * The privileged launch backend, if this runtime has one.
     *
     * It is not created here: the supervisor is a **separate root process**
     * that owns the IPC socket, the watchdog and the durable manifest, and it
     * outlives this daemon on purpose — killing the daemon must not become an
     * unbounded lease extension. What happens here is only that the daemon
     * finds it and speaks to it.
     *
     * It stays `null` when the trusted boot path left no binding. That is
     * fail-closed and it is deliberate: every handler that needs a proof
     * refuses without one, which is the right answer, whereas a daemon that
     * invented a backend would answer "proven stopped" about generations that
     * are still running.
     */
    let managedFencingBackend: ReturnType<typeof createLauncherClient> | null = null;
    let releaseManagedWriterLock: (() => Promise<void>) | null = null;
    if (managedIdentity.status === 'active') {
      const lock = await acquireManagedWriterLock({ runtimeId: managedIdentity.identity.runtimeId });
      if (!lock.ok) {
        // Never steal and never guess: another writer may hold the receipts.
        throw new Error(`[managed] writer lock unavailable (${lock.reason}); refusing to start`);
      }
      managedWriterLockHeld = true;
      releaseManagedWriterLock = lock.release;

      // The address in the marker has to be the machine this daemon actually
      // registered as. A provisioner that wrote one id while the daemon
      // registered another leaves the parent publishing readiness for a
      // machine nobody is listening on — and, worse, possibly for somebody
      // else's. Compared here rather than trusted, and a mismatch refuses the
      // start rather than degrading to the legacy path.
      if (managedIdentity.identity.happyMachineId !== machineId) {
        throw new Error(
          '[managed] provisioned Happy machine id does not match the registered machine; refusing to start',
        );
      }


      /*
       * Where the supervisor is comes from the **canonical state directory**
       * the provisioning marker named, written there by the trusted boot path
       * before the agent uid existed. There is no environment fallback: an
       * inherited value is chosen by whoever started this process, and a daemon
       * pointed at somebody else's socket is told whatever that socket likes.
       *
       * The boot token stops here. It is handed to the client and never put
       * into the environment a provider later inherits.
       */
      const launcher = readManagedLauncherBinding({
        stateDir: managedIdentity.identity.stateDir,
        deps: defaultProvisioningDeps,
      });
      let readinessLauncher: Parameters<typeof createManagedSupervisorReadiness>[0]['launcher'] = null;
      if (launcher.ok) {
        const client = createLauncherClient({
          token: launcher.binding.token,
          deps: createUnixSocketRequest(launcher.binding.socketPath),
        });
        managedFencingBackend = client;
        readinessLauncher = { binding: launcher.binding, hello: client.hello };
        logger.debug('[managed] privileged launch backend bound');
      } else {
        // Named, not detailed: the reason is a fixed classifier, and the paths
        // and token behind it are not log material.
        logger.debug(`[managed] no privileged launch backend (${launcher.reason})`);
      }

      const supervisorReadiness = createManagedSupervisorReadiness({
        admitted: managedIdentity,
        markerPath: managedMarkerPath,
        launcher: readinessLauncher,
      });
      const observeSupervisorReadiness = async () => {
        const observation = await supervisorReadiness.observe();
        if (!observation.verified) {
          try { logger.debug(`[managed] supervisor readiness ${observation.reason}`); }
          catch { /* Diagnostic failure cannot change the readiness result. */ }
        }
        return observation;
      };
      await observeSupervisorReadiness();

      /*
       * The volume seal: written **once**, on the boot that observed it.
       *
       * The provider id comes from the marker only root can write, and the
       * device and filesystem identity are observed here — the runtime cannot
       * derive the first and the parent cannot see the other two, which is why
       * the three are bound together rather than any one of them being taken
       * as the answer. An unobservable volume seals nothing: not knowing is
       * not evidence, and a seal written on a guess is what would later let a
       * volume full of real work be called freshly initialised.
       */
      const identityForFacts = managedIdentity.identity;
      const volume = await resolveManagedVolumeBinding({
        stateDir: identityForFacts.stateDir,
        providerVolumeId: identityForFacts.providerVolumeId,
        observe: () => observeManagedVolume({ projectRoot: MANAGED_PROJECT_ROOT }),
        deps: defaultProvisioningDeps,
      });
      if (!volume.ok) {
        logger.debug(`[managed] volume not bound (${volume.reason})`);
      }

      /*
       * A status read answers with what this daemon can actually verify, and
       * verifies it **again on every read**.
       *
       * Nothing below is cached: the mount table is re-read, the filesystem
       * identity is re-read, the completion record is re-read through its
       * trusted path, and the isolation backend is asked again. A status that
       * answered from a snapshot would keep saying ready after the volume was
       * detached or the backend stopped answering — and the parent dispatches
       * on that answer.
       *
       * Without a seal every axis stays at its fail-closed value. That is not
       * a degraded mode to be improved by assuming something: a runtime that
       * cannot say which volume it is on has nothing to compare a record to.
       */
      const bound = volume.ok ? volume.binding : null;
      managedRuntimeFacts = async () => {
        const observation = await observeSupervisorReadiness();
        return {
          filesystem: bound === null
            ? { ok: false, reason: 'volume-evidence-unavailable' }
            : resolveManagedFilesystemFacts({
              mountinfo: readMountinfoText() ?? '',
              projectRoot: MANAGED_PROJECT_ROOT,
              binding: bound,
              readFsUuid: (device) => readFsUuidForDevice(device),
              verifyOpenDevice: verifyOpenPathDevice,
            }),
          restore: bound === null
            ? { status: 'pending', checkpointId: null, manifestDigest: null }
            : readManagedRestoreState({
              stateDir: identityForFacts.stateDir,
              // The record is read **against the volume that is mounted now**,
              // not against the one it claims to describe. A record beside a
              // different filesystem is a record about something else.
              volume: { volumeId: bound.providerVolumeId, deviceUuid: bound.fsUuid },
              deps: defaultProvisioningDeps,
            }),
          isolation: {
            verified: observation.verified,
            backend: identityForFacts.isolation.backend,
          },
        };
      };
      logger.debug(`[managed] runtime ${managedIdentity.identity.runtimeId} admitted`);
    }
    let machineAutomationKey = loadOrCreateMachineAutomationKey(configuration.automationKeyFile);
    // aplus-dev-studio specs/e2ee-machine-control-boundary R13/R14 — which client-sealed
    // automations, follow-ups and scripts this daemon acts on.
    const payloadTrust: PayloadTrust = {
      mode: configuration.machineControl,
      customerPublicKey: credentials.encryption.type === 'dataKey' ? credentials.encryption.publicKey : null,
      machineAutomationPublicKey: machineAutomationKey.publicKey,
    };
    // Each unauthenticated payload is recorded once per revision rather than on every tick.
    const recordedUnauthenticated = new Set<string>();
    const recordUnauthenticated = (what: string) => {
      if (recordedUnauthenticated.has(what)) return;
      recordedUnauthenticated.add(what);
      logger.debug(`[DAEMON RUN] Running ${what} sealed anonymously (unauthenticated sender; refused under strict machine control)`);
    };
    const mcpCallerGrantKeyPair = tweetnacl.box.keyPair();
    const difficultyRoutingHostKey = createDifficultyRoutingHostKey();
    const difficultyRoutingHost = new DifficultyRoutingClassifierHost(difficultyRoutingHostKey, {
      authorize: authorizeDifficultyRoutingRequest,
    });
    const difficultyRoutingMachineMetadata: MachineMetadata = {
      ...daemonMachineMetadata,
      difficultyRouting: {
        version: 1,
        protocol: DIFFICULTY_ROUTING_POLICY_VERSION,
        hostProcessKeyId: difficultyRoutingHostKey.id,
        hostProcessPublicKey: encodeBase64(difficultyRoutingHostKey.publicKey),
        // Advertised from the base metadata, not only from `host.capability()`: the readiness
        // refresh rebuilds `difficultyRouting` from this object, so anything missing here is
        // dropped the first time readiness changes.
        timingVersions: [1, 2],
        maxRelayTtlMs: 3000,
        classifier: {
          kind: 'transformers-binary',
          modelMaxInputTokens: DIFFICULTY_ROUTING_MAX_INPUT_TOKENS,
          maxInputChars: DIFFICULTY_ROUTING_MAX_INPUT_CHARS,
          onnxSha256: '444c99b6f4d417e50859f73e1557db11943a2ad073ce4050a65f1b7d39403038',
          tokenizerJsonSha256: 'acadd7d076a55a97edf9fb0521a0a2e9cf8cbbdd62e4d793f2aa3d1900916356',
          revision: DIFFICULTY_CLASSIFIER_REVISION,
        },
        limits: {
          concurrency: 1,
          queueSize: 8,
          requestDeadlineMs: 1000,
        },
      },
    };
    const mcpCallerGrantConsumer = new McpCallerGrantEnvelopeConsumer({
      machineId,
      secretKey: mcpCallerGrantKeyPair.secretKey,
      // A protected work machine's Studio grants are v2 and name this binding.
      workMachine: executionBinding && {
        accountId: executionBinding.accountId,
        machineId: executionBinding.machineId,
        deviceId: executionBinding.deviceId,
        generation: executionBinding.generation,
      },
    });
    // aplus-dev-studio specs/agent-app-session-prewarm D7: a warm app session's turn grant is opened by the same consumer.
    const appWarmTurnGrants = createAppWarmTurnGrants({
      consume: (envelope, context) => mcpCallerGrantConsumer.consume(envelope, context),
    });
    // aplus specs/org-agent-plan §6.3-2: the Studio seals plan grants to the same published key.
    const agentPlanGrantConsumer = new AgentPlanGrantEnvelopeConsumer({
      machineId,
      secretKey: mcpCallerGrantKeyPair.secretKey,
    });

    // Setup state - key by PID
    const pidToTrackedSession = new Map<number, TrackedSession>();
    const chatAttachmentLaunches = createChatAttachmentLaunches();
    const chatAttachmentExecutions = createChatAttachmentExecutions({
      children: () => pidToTrackedSession.values(),
      isAlive: (session) => session.childProcess?.exitCode === null && session.childProcess.signalCode === null && isPidAlive(session.pid),
      credentialRevision: (session) => JSON.stringify([
        session.agentEnvironment?.[SETUP_TOKEN_BINDING_ENV], session.agentEnvironment?.[MANUAL_PERSONAL_ENV],
        session.agentEnvironment?.[ORG_ENDPOINT_BINDING_ENV], session.agentEnvironment?.[PERSONAL_ENDPOINT_BINDING_ENV],
        session.sharedSetupTokenAccount,
      ]),
    });
    const persistAttachmentCredentialBinding: typeof persistSetupTokenBinding = (session, binding, manualRef) => {
      chatAttachmentExecutions.revoke(session);
      return persistSetupTokenBinding(session, binding, manualRef);
    };
    const recoverAttachmentCredentialBinding: typeof recoverSetupTokenBindingPersistence = (session, binding) => {
      chatAttachmentExecutions.revoke(session);
      return recoverSetupTokenBindingPersistence(session, binding);
    };
    // T1c-b2 H2 owner-contact launch bindings; assigned with the owned-spawn runtime below. Until then a
    // launch gets no capability pipe and its host no binding.
    let callerLaunches: ReturnType<typeof createAgentCallerLaunches> | null = null;
    /** H3: the lineage an owned session's launch binds (owned journal); null for any other launch. */
    let ownedLaunchLineage: ((sessionId: string) => Promise<OwnedLaunchLineage | 'unknown' | null>) | null = null;
    /** H3: an owned host-custody launch needs the owner-contact pipe, which only the direct spawn carries. */
    let ownedPipeOnlyLaunch: ((options: SpawnSessionOptions) => boolean) | null = null;
    // aplus-dev-studio strict-followup-plan F2 — a non-forced worktree removal waits for these to leave.
    worktreeRemovalReservations.setLiveSessions(() => [...pidToTrackedSession.values()]
      .map((session) => ({ pid: session.pid, directory: session.directory ?? session.happySessionMetadataFromLocalWebhook?.path })));
    let writeScopeRuntime: SessionWriteScopeRuntime | null = null;
    /**
     * Generations this daemon launched through the supervisor, by pid.
     *
     * The daemon's ordinary stop path signals a pid; for these it must not.
     * Keeping the key here is what lets that path tell the two apart.
     */
    const managedGenerationForPid = new Map<number, { runId: string; attemptId: string; epoch: number }>();
    /**
     * Which launch each managed report is allowed to be. Filled between the
     * supervisor's two phases and read by the control server's verifier.
     */
    const managedLaunchRegistry = createManagedLaunchRegistry();
    /**
     * The control server's port, read at launch rather than captured.
     *
     * The dispatch surface is built before the server is listening; a value
     * captured here would be the one from before it had a port.
     */
    let managedControlPortValue = 0;
    const managedControlPort = () => managedControlPortValue;
    /** Who may report, keyed by generation. Revoked wherever one stops. */
    const managedReportAuthority = createManagedReportAuthority({
      discard: (launchId) => managedLaunchRegistry.discard(launchId),
    });
    /**
     * The backend, with report authority revoked on every stop that reaches it.
     *
     * Wrapped rather than added at each call site: this is the one place every
     * backend stop passes through, and a stop path that forgot to revoke is
     * exactly the gap this closes. Revoked **before** the stop is requested —
     * after it, a report racing the request would still be admitted.
     */
    const managedReportRevokingBackend = (
      backend: NonNullable<typeof managedFencingBackend>,
    ) => ({
      ...backend,
      requestStop: async (input: { runId: string; attemptId: string; epoch: number; pgid: number | null }) => {
        managedReportAuthority.revoke(input);
        return backend.requestStop(input);
      },
    });
    /**
     * The wall-clock instant a launch may report until: its write lease, and
     * nothing added to it.
     *
     * An earlier version put a floor under this so a nearly-expired lease still
     * left the child room to say it started. That floor could exceed the lease,
     * which is authority to report for a generation that has lost the right to
     * write — the very thing binding to the lease was meant to prevent. A lease
     * with no room left is a launch that should not have happened, and
     * `prepare` already refuses one that is gone.
     */
    /**
     * The one monotonic clock the managed daemon reads.
     *
     * `leaseExpiresMonotonic` crosses to the supervisor, which enforces it
     * against `systemMonotonicNow` (`/proc/uptime`, system-wide). The daemon
     * used `process.hrtime.bigint()` — also monotonic, but read from a
     * different clock domain (`CLOCK_MONOTONIC`) with its own arbitrary
     * origin, and one that counts suspension differently from boot-time
     * uptime. Neither origin is knowable from the other, so two readers of the
     * same deadline are comparing two different numbers; that is not a skew
     * that averages out, it is two different deadlines. Reading one shared
     * function removes the assumption rather than estimating the offset.
     * (No Fly suspend has been reproduced here — the domains differ on paper
     * and that is enough reason not to mix them.)
     *
     * Both daemon sites read this, so they cannot drift apart from each other
     * either — moving only one would extend report authority past the lease
     * it is supposed to be bound to.
     */
    const managedMonotonicNow = (): number => systemMonotonicNow();
    const managedReportExpiryFor = (leaseExpiresMonotonic: number): number =>
      Date.now() + (leaseExpiresMonotonic - managedMonotonicNow());
    const managedReportVerifier = createManagedReportVerifier({
      registry: managedLaunchRegistry,
      now: Date.now,
    });
    // Only placeholders restored from the previous daemon belong here. A new
    // spawn in this process still has a live webhook awaiter and must retain
    // PENDING_SPAWN_OWNER protection until that webhook arrives.
    const recoveredPendingSpawnStartedAt = new Map<number, number>();
    const unverifiedRecoveredHomeDirs: string[] = [];
    const unverifiedRecoveredContextFiles: string[] = [];
    // When a session was adopted from a previous daemon, keyed by PID. Feeds the
    // idle guard's grace window — an adopted session keeps its real age, so it
    // can be reap-eligible the instant it is adopted.
    const pidToAdoptedAt = new Map<number, number>();
    // Session a stop signal was sent to, keyed by PID, until that process exits.
    // An exiting process still reports, and must not be adopted back.
    const pidToStoppedSessionId = new Map<number, string>();
    const deadSessionsToCleanup: PersistedTrackedSession[] = [];

    // Read once and share: session recovery, the orphan home-dir sweep and the
    // finished-session map all need the same snapshot, and nothing writes
    // sessions.json in between.
    const persistedSessions = readPersistedSessions();

    // Recover sessions from previous daemon run
    const windowsTrialRequested = process.platform === 'win32' && Boolean(process.env.HAPPY_STANDALONE_WINDOWS_LAUNCHER);
    const previousState = await readDaemonState();
    if (previousState?.trackedSessions?.length) {
      logger.debug(`[DAEMON RUN] Found ${previousState.trackedSessions.length} sessions from previous daemon (state: ${previousState.state || 'unknown'})`);
      for (const persisted of previousState.trackedSessions) {
        const processIdentity = windowsTrialRequested ? 'unverified' : classifyRecoveredTrackedProcess({
          pid: persisted.pid,
          recordedStartedAt: persisted.startedAt,
          isPidAlive,
          processStartedAt: isPidAlive(persisted.pid) ? await getProcessStartedAt(persisted.pid) : undefined,
        });
        if (processIdentity === 'verified') {
          const recovered: TrackedSession = {
            // The state file records who and where, but not the session's
            // encryption or resume cursor. Without them preserveSessionForResume
            // bails, so the reaper would later kill this session without ever
            // writing its cursor to disk and resume would refuse for good
            // (2026-08-15 incident). sessions.json has both.
            ...(persisted.happySessionId
              ? hydrateTrackedSessionFromPersisted(persistedSessions[persisted.happySessionId])
              : {}),
            startedBy: persisted.startedBy,
            pid: persisted.pid,
            directory: persisted.directory,
            happySessionId: persisted.happySessionId,
            resumeTargetSessionId: persisted.resumeTargetSessionId,
            tmuxSessionId: persisted.tmuxSessionId,
            // The state file's staged home dir is the more current one; fall
            // back to the persisted record rather than clobbering it.
            ...(persisted.userHomeDir ? { userHomeDir: persisted.userHomeDir } : {}),
            ...(persisted.deferredContinuationContextFile
              ? { deferredContinuationContextFile: persisted.deferredContinuationContextFile }
              : {}),
            // A live shared-PC session keeps switching accounts after the daemon restarts.
            ...(persisted.sharedSetupTokenAccount ? { sharedSetupTokenAccount: persisted.sharedSetupTokenAccount } : {}),
            ...(persisted.sharedSetupTokenAccountsLeft ? { sharedSetupTokenAccountsLeft: persisted.sharedSetupTokenAccountsLeft } : {}),
            // A recovered native screen a person may sit at keeps the idle guard's local protection (specs/terminal-native-agent).
            ...(persisted.terminalAttach ? { terminalAttach: true } : {}),
          };
          pidToTrackedSession.set(persisted.pid, recovered);
          if (!persisted.happySessionId) {
            recoveredPendingSpawnStartedAt.set(persisted.pid, persisted.startedAt);
          }
          logger.debug(`[DAEMON RUN] Recovered alive session PID ${persisted.pid}, sessionId: ${persisted.happySessionId || 'pending'}`);
        } else if (processIdentity === 'unverified') {
          if (persisted.userHomeDir) unverifiedRecoveredHomeDirs.push(persisted.userHomeDir);
          if (persisted.deferredContinuationContextFile) {
            unverifiedRecoveredContextFiles.push(persisted.deferredContinuationContextFile);
          }
          logger.debug(
            `[DAEMON RUN] Skipped unverified previous session PID ${persisted.pid}, sessionId: ${persisted.happySessionId || 'pending'}`,
          );
        } else {
          deadSessionsToCleanup.push(persisted);
          logger.debug(
            `[DAEMON RUN] Previous session PID ${persisted.pid} is ${processIdentity} (sessionId: ${persisted.happySessionId || 'pending'})`,
          );
        }
      }
    } else if (!previousState) {
      // Silence here used to hide the whole failure: a lost state file looks
      // exactly like a first-ever start, so sessions orphaned by the previous
      // daemon left no trace in the log. Adoption below still recovers them —
      // this line is what makes the recovery visible when it happens.
      logger.debug('[DAEMON RUN] No previous daemon state found; any sessions left by a previous daemon must be adopted');
    }

    // Sweep stale /tmp/happy-session-* directories from previous runs. Any
    // directory we don't claim through a live tracked session is removed so
    // credentials and logs don't accumulate across crashes or ungraceful
    // restarts.
    try {
      const liveHomeDirs = Array.from(pidToTrackedSession.values())
        .map((s) => s.userHomeDir)
        .filter((d): d is string => typeof d === 'string');
      // Resumable sessions keep their staged identity across restarts
      // (2026-07-23 incident) — their dirs are claimed, not orphans.
      const resumableHomeDirs = Object.values(persistedSessions)
        .map((s) => s.userHomeDir)
        .filter((d): d is string => typeof d === 'string');
      const removed = windowsTrialRequested ? [] : await sweepOrphanUserHomeDirs([
        ...liveHomeDirs,
        ...unverifiedRecoveredHomeDirs,
        ...resumableHomeDirs,
        ...preparedMachineLaunchHomeDirs(),
      ]);
      if (removed.length > 0) {
        logger.debug(`[DAEMON RUN] Swept ${removed.length} orphan user home dir(s) from /tmp`);
      }
    } catch (e) {
      logger.debug(`[DAEMON RUN] Orphan sweep failed: ${e instanceof Error ? e.message : String(e)}`);
    }

    try {
      const pendingContextFiles = [
        ...Array.from(pidToTrackedSession.values())
          .map((session) => session.deferredContinuationContextFile)
          .filter((file): file is string => typeof file === 'string'),
        ...unverifiedRecoveredContextFiles,
        ...Object.values(persistedSessions)
          .map((session) => session.deferredContinuationContextFile)
          .filter((file): file is string => typeof file === 'string'),
      ];
      const removed = windowsTrialRequested ? [] : await sweepOrphanDeferredContinuationContextFiles(
        configuration.happyHomeDir,
        pendingContextFiles,
      );
      if (removed.length > 0) {
        logger.debug(`[DAEMON RUN] Swept ${removed.length} orphan deferred continuation context file(s)`);
      }
    } catch (e) {
      logger.debug(`[DAEMON RUN] Deferred continuation context sweep failed: ${e instanceof Error ? e.message : String(e)}`);
    }

    // Retain session data after process exits so resume can still find it.
    // Pre-populate from disk so sessions survive daemon restarts.
    const sessionIdToFinishedSession = new Map<string, TrackedSession>();
    const idleStoppedChannelChildren = new WeakSet<TrackedSession>();
    for (const [id, s] of Object.entries(persistedSessions)) {
      sessionIdToFinishedSession.set(id, {
        ...hydrateTrackedSessionFromPersisted(s),
        startedBy: 'persisted',
        happySessionId: id,
        pid: 0,
      });
    }
    if (Object.keys(persistedSessions).length > 0) {
      logger.debug(`[DAEMON RUN] Loaded ${Object.keys(persistedSessions).length} persisted sessions from disk`);
    }

    // Session spawning awaiter system
    const pidToAwaiter = new Map<number, (session: TrackedSession) => void>();

    // Helper functions
    const getCurrentChildren = () => Array.from(pidToTrackedSession.values());
    standaloneWindows = await createStandaloneWindowsRuntime({ homeDir: configuration.happyHomeDir,
      env: process.env, managed: managedIdentity.status === 'active', getChildren: getCurrentChildren,
      onRetired: pid => onChildExited(pid) });
    // Terminals run under the verified launcher in their own Job and close with the drain (W0-5h).
    if (standaloneWindows) configureWindowsTerminalHost(standaloneWindows.terminalHost);
    const contextIsolationHostEnabled = process.env.HAPPY_CONTEXT_ISOLATION_HOST !== '0'
      && process.platform !== 'win32' && managedIdentity.status !== 'active';
    const admitSubprocess = contextIsolationHostEnabled ? createSubprocessWriteAdmission({ home: configuration.happyHomeDir }) : undefined;
    const reserveLegacyDispatch = contextIsolationHostEnabled ? createLegacyDispatchAdmission({ home: configuration.happyHomeDir }) : undefined;
    // codexcli-org-requirements R10.5: which sessions' organizations switched autopilot off, as the
    // session processes recorded it, and the daemon's own entries in the organization audit.
    const orgRequirementsSessions = createOrgRequirementsStore({ happyHomeDir: configuration.happyHomeDir, serverUrl: configuration.serverUrl, accountKey: 'daemon' });
    const orgRequirementsDaemonAudit = createOrgRequirementsAuditLog({ path: join(configuration.happyHomeDir, 'logs', 'org-requirements.jsonl'), sessionId: () => null });
    const autonomousQualityGateStore = await AutonomousQualityGateRunStore.open(
      join(configuration.happyHomeDir, 'autonomous-quality-gates.json'),
    );
    const autonomousQualityGateRegistry = new AutonomousQualityGateDaemonRegistry({
      store: autonomousQualityGateStore,
      capture: captureAutonomousWorktreeFingerprint,
      runPhase: (phase, cwd, signal) => standaloneWindows
        ? Promise.reject(new Error('Standalone Windows trial cannot run unfenced quality-gate commands'))
        : runAutonomousQualityGatePhase(phase, { cwd, signal,
            ...(admitSubprocess ? { admitSubprocess, reserveLegacyDispatch } : {}) }),
      sendRepair: async (sessionId, message, options) => {
        const session = getCurrentChildren().find(candidate => candidate.happySessionId === sessionId);
        if (!session?.encryption) throw new Error(`Session encryption unavailable for ${sessionId}`);
        await sendAutonomousQualityGateRepair({
          sessionId,
          message,
          token: credentials.token,
          serverUrl: configuration.serverUrl,
          encryption: session.encryption,
          signal: options.signal,
          timeoutMs: options.timeoutMs,
        });
      },
      resolveSessionDirectory: async (sessionId, requestedDirectory) => {
        const session = getCurrentChildren().find(candidate => candidate.happySessionId === sessionId);
        const sessionDirectory = session?.happySessionMetadataFromLocalWebhook?.path ?? session?.directory;
        if (!sessionDirectory) return null;
        try {
          const [canonicalSessionDirectory, canonicalRequestedDirectory] = await Promise.all([
            fs.realpath(sessionDirectory),
            fs.realpath(requestedDirectory),
          ]);
          return canonicalSessionDirectory === canonicalRequestedDirectory
            ? canonicalSessionDirectory
            : null;
        } catch {
          return null;
        }
      },
      getSessionRuntime: (sessionId) => {
        const runtime = getCurrentChildren().find(candidate => candidate.happySessionId === sessionId)?.runtime;
        return {
          idle: !!runtime && !runtime.thinking && !runtime.hasOpenToolCall && !runtime.pendingUserInput,
          ...(runtime?.assistantTurns !== undefined ? { turns: runtime.assistantTurns } : {}),
          ...(runtime?.providerTokens !== undefined ? { tokens: runtime.providerTokens } : {}),
          ...(runtime?.lastTurnEndAt !== undefined ? { lastTurnEndAt: runtime.lastTurnEndAt } : {}),
        };
      },
      onPersistenceError: error => logger.warn('[AUTONOMOUS QUALITY GATE] Failed to persist runtime state', error),
    });

    // Serialize tracked sessions for disk persistence
    const sessionStartTimes = restoreSessionStartTimes({
      trackedSessions: getCurrentChildren(),
      persistedSessions: previousState?.trackedSessions ?? [],
      now: Date.now(),
    });
    /**
     * Put an adopted session into tracking. Shared by the startup sweep and the
     * report-driven path so both get identical bookkeeping.
     */
    const trackAdoptedSession = (sessionId: string, session: TrackedSession, startedAt: number) => {
      // Carry over the encryption material loaded from disk. findTrackedSessionById
      // prefers the tracked map over the resumable-session map, so an adopted
      // session without it would shadow the resumable record and make resume fail
      // with "no stored encryption data" — worse than not adopting at all.
      const resumable = sessionIdToFinishedSession.get(sessionId);
      if (resumable?.encryption) {
        session.encryption = resumable.encryption;
      }
      recoveredPendingSpawnStartedAt.delete(session.pid);
      pidToTrackedSession.set(session.pid, session);
      sessionStartTimes.set(session.pid, startedAt);
      pidToAdoptedAt.set(session.pid, Date.now());
    };

    // Adopt live sessions the persisted store knows about but we don't. The
    // report-driven path (onHappySessionRuntime) only catches sessions that
    // still talk; a session whose runtime is wedged is silent forever, and
    // nothing else would ever put it in front of the zombie sweep. Runs on
    // every startup, not just when the previous state was lost — a partially
    // written state file leaves the same gap.
    try {
      const startupOrphans = await collectStartupOrphans({
        persistedSessions,
        trackedPids: new Set(pidToTrackedSession.keys()),
        isPidAlive,
        getProcessStartedAt,
        now: Date.now(),
      });
      for (const orphan of startupOrphans) {
        trackAdoptedSession(orphan.sessionId, orphan.session, orphan.startedAt);
        logger.debug(
          `[DAEMON RUN] Adopted orphan session ${orphan.sessionId} at startup (pid ${orphan.session.pid}, startedBy ${orphan.session.startedBy})`,
        );
      }
      if (startupOrphans.length > 0) {
        logger.debug(`[DAEMON RUN] Adopted ${startupOrphans.length} orphan session(s) left by a previous daemon`);
      }
    } catch (e) {
      logger.debug(`[DAEMON RUN] Startup orphan adoption failed: ${e instanceof Error ? e.message : String(e)}`);
    }

    const serializeTrackedSessions = (): PersistedTrackedSession[] => {
      return Array.from(pidToTrackedSession.values()).map(s => ({
        pid: s.pid,
        directory: s.directory,
        happySessionId: s.happySessionId,
        resumeTargetSessionId: s.resumeTargetSessionId,
        startedBy: s.startedBy,
        tmuxSessionId: s.tmuxSessionId,
        startedAt: sessionStartTimes.get(s.pid) ?? Date.now(),
        userHomeDir: s.userHomeDir,
        deferredContinuationContextFile: s.deferredContinuationContextFile,
        sharedSetupTokenAccount: s.sharedSetupTokenAccount,
        sharedSetupTokenAccountsLeft: s.sharedSetupTokenAccountsLeft,
        ...(s.terminalAttach ? { terminalAttach: true } : {}),
      }));
    };

    // Forward declaration — assigned after fileState is available
    let persistTrackedSessions: () => void = () => {};

    const releaseRecoveredPendingAfterPidReuse = (pid: number) => {
      const stalePending = pidToTrackedSession.get(pid);
      recoveredPendingSpawnStartedAt.delete(pid);
      pidToTrackedSession.delete(pid);
      sessionStartTimes.delete(pid);
      pidToAdoptedAt.delete(pid);
      persistTrackedSessions();
      logger.debug(`[DAEMON RUN] Released recovered pending spawn after PID reuse was detected (pid ${pid})`);
      const recoverableTarget = stalePending?.resumeTargetSessionId && readPersistedSessions()[stalePending.resumeTargetSessionId];
      if (stalePending?.userHomeDir && !recoverableTarget) {
        void unstageUserCredentials(stalePending.userHomeDir).then(
          () => logger.debug(`[DAEMON RUN] Unstaged reused-PID pending home dir ${stalePending.userHomeDir}`),
          (error) => logger.debug(
            `[DAEMON RUN] Failed to unstage reused-PID pending home dir: ${error instanceof Error ? error.message : String(error)}`,
          ),
        );
      }
      removeDeferredContinuationContextFile(stalePending?.deferredContinuationContextFile);
    };

    // Handle webhook from happy session reporting itself
    const onHappySessionWebhook = async (sessionId: string, sessionMetadata: Metadata, encryption?: SessionEncryptionData): Promise<void> => {
      logger.debugLargeJson(`[DAEMON RUN] Session reported`, sessionMetadata);

      const pid = sessionMetadata.hostPid;
      if (!pid) {
        logger.debug(`[DAEMON RUN] Session webhook missing hostPid for sessionId: ${sessionId}`);
        return;
      }

      // Looked up first, and only for a recovered placeholder: everything below reads and writes the
      // tracking maps in one turn, so another report cannot land in between.
      const processStartedAt = recoveredPendingSpawnStartedAt.has(pid) ? await getProcessStartedAt(pid) : undefined;

      logger.debug(`[DAEMON RUN] Session webhook: ${sessionId}, PID: ${pid}, started by: ${sessionMetadata.startedBy || 'unknown'}, hasEncryption: ${!!encryption}`);
      logger.debug(`[DAEMON RUN] Current tracked sessions before webhook: ${Array.from(pidToTrackedSession.keys()).join(', ')}`);

      // A resumed child re-persists this record at startup, before it has
      // reported any runtime. Carry the preserved skip-baseline forward or the
      // rewrite drops it, and a child that dies inside that window would resume
      // from the server head again — swallowing the very messages it was
      // resumed to deliver (2026-08-05 incident).
      const expected = pidToTrackedSession.get(pid);
      const bound = readSetupTokenResumeSelection(expected?.agentEnvironment);
      if (bound && isMachineSetupTokenBinding(bound.binding)
        && (bound.binding.execution.sessionId !== sessionId || expected?.resumeTargetSessionId !== sessionId)) {
        throw new MachineRotationError('SESSION_MISMATCH');
      }
      const preserved = sessionIdToFinishedSession.get(sessionId);
      const inheritedLastProcessedSeq = preserved?.runtime?.lastProcessedSeq ?? preserved?.persistedLastProcessedSeq;
      let existingSession = pidToTrackedSession.get(pid);
      let rejectedRecoveredPendingReason: string | undefined;
      const recoveredPendingStartedAt = recoveredPendingSpawnStartedAt.get(pid);
      if (existingSession && recoveredPendingStartedAt !== undefined) {
        const decision = decideRecoveredPendingWebhook({
          sessionId,
          hostPid: pid,
          tracked: existingSession,
          resumable: preserved,
          recoveredPendingStartedAt,
          isPidAlive,
          processStartedAt,
        });
        if (decision.action === 'promote') {
          existingSession = decision.session;
          recoveredPendingSpawnStartedAt.delete(pid);
          pidToTrackedSession.set(pid, existingSession);
        } else if (decision.action === 'release-and-register-external') {
          releaseRecoveredPendingAfterPidReuse(pid);
          existingSession = undefined;
        } else {
          rejectedRecoveredPendingReason = decision.reason;
          existingSession = undefined;
        }
      }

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
          lastProcessedSeq: inheritedLastProcessedSeq,
          agentEnvironment: existingSession?.agentEnvironment ?? preserved?.agentEnvironment,
          deferredContinuationContextFile:
            existingSession?.deferredContinuationContextFile
            ?? preserved?.deferredContinuationContextFile,
        });
      }

      if (rejectedRecoveredPendingReason) {
        logger.debug(
          `[DAEMON RUN] Ignoring recovered pending webhook ${sessionId} for PID ${pid}: ${rejectedRecoveredPendingReason}`,
        );
        return;
      }

      // Check if we already have this PID (daemon-spawned)
      if (existingSession && existingSession.startedBy === 'daemon') {
        // Update daemon-spawned session with reported data
        recoveredPendingSpawnStartedAt.delete(pid);
        existingSession = mergeTrackedSessionWebhook({
          tracked: existingSession,
          sessionId,
          metadata: sessionMetadata,
          ...(encryption ? { encryption } : {}),
          ...(inheritedLastProcessedSeq !== undefined
            ? { persistedLastProcessedSeq: inheritedLastProcessedSeq }
            : {}),
        });
        pidToTrackedSession.set(pid, existingSession);
        if (!sessionStartTimes.has(pid)) {
          sessionStartTimes.set(pid, Date.now());
        }
        logger.debug(`[DAEMON RUN] Updated daemon-spawned session ${sessionId} with metadata`);

        // Resolve any awaiter for this PID
        const awaiter = pidToAwaiter.get(pid);
        if (awaiter) {
          pidToAwaiter.delete(pid);
          awaiter(existingSession);
          logger.debug(`[DAEMON RUN] Resolved session awaiter for PID ${pid}`);
        }

        persistTrackedSessions();
      } else if (!existingSession) {
        // New session started externally
        const trackedSession: TrackedSession = {
          startedBy: 'happy directly - likely by user from terminal',
          happySessionId: sessionId,
          happySessionMetadataFromLocalWebhook: sessionMetadata,
          encryption,
          pid,
          persistedLastProcessedSeq: inheritedLastProcessedSeq,
        };
        recoveredPendingSpawnStartedAt.delete(pid);
        pidToTrackedSession.set(pid, trackedSession);
        sessionStartTimes.set(pid, Date.now());
        logger.debug(`[DAEMON RUN] Registered externally-started session ${sessionId}`);
        persistTrackedSessions();
      }
    };

    /**
     * Take over a live session this daemon isn't tracking. Returns the adopted
     * session, or undefined when it can't be identified (logged, not thrown).
     */
    const adoptOrphanSession = (sessionId: string, hostPid?: number): TrackedSession | undefined => {
      // Read from disk rather than the startup snapshot: the previous daemon may
      // have written this session's record moments before it died.
      const adoption = resolveOrphanAdoption({
        sessionId,
        ...(hostPid !== undefined ? { hostPid } : {}),
        persistedSessions: readPersistedSessions(),
        isPidAlive,
        trackedPidOwner: (pid) => resolveTrackedPidOwner(pidToTrackedSession.get(pid)),
        stoppedPidOwner: (pid) => pidToStoppedSessionId.get(pid),
        now: Date.now(),
      });

      if (!adoption.adopted) {
        logger.debug(`[DAEMON RUN] Cannot adopt untracked session ${sessionId}: ${adoption.reason}`);
        return undefined;
      }

      const { session, startedAt } = adoption;
      trackAdoptedSession(sessionId, session, startedAt);
      persistTrackedSessions();
      logger.debug(
        `[DAEMON RUN] Adopted orphan session ${sessionId} (pid ${session.pid}, startedBy ${session.startedBy}, age ${Math.round((Date.now() - startedAt) / 60_000)}m)`,
      );
      return session;
    };

    const onHappySessionRuntime = async (
      sessionId: string,
      runtime: {
        reportSeq?: number;
        thinking?: boolean;
        hasOpenToolCall?: boolean;
        pendingUserInput?: boolean;
        lastUserInteractionAt?: number;
        lastTurnEndAt?: number;
        assistantTurns?: number;
        providerTokens?: number;
        launchedBackgroundJob?: boolean;
        lastProcessedSeq?: number;
        mode?: 'local' | 'remote';
        terminalScreen?: boolean;
        providerIdentity?: ProviderIdentity;
        updatedAt: number;
      },
      reporter?: { hostPid?: number },
    ): Promise<void> => {
      // Same order as the webhook: look up first, then decide on current state in one turn.
      const processStartedAt = reporter?.hostPid !== undefined && recoveredPendingSpawnStartedAt.has(reporter.hostPid)
        ? await getProcessStartedAt(reporter.hostPid) : undefined;
      let trackedSession = getCurrentChildren().find(session => session.happySessionId === sessionId);
      if (!trackedSession && reporter?.hostPid !== undefined) {
        const promotion = resolveRecoveredPendingPromotion({
          sessionId,
          hostPid: reporter.hostPid,
          tracked: pidToTrackedSession.get(reporter.hostPid),
          resumable: sessionIdToFinishedSession.get(sessionId),
          recoveredPendingStartedAt: recoveredPendingSpawnStartedAt.get(reporter.hostPid),
          isPidAlive,
          processStartedAt,
        });
        if (promotion.promoted) {
          trackedSession = promotion.session;
          recoveredPendingSpawnStartedAt.delete(reporter.hostPid);
          pidToTrackedSession.set(reporter.hostPid, trackedSession);
          persistTrackedSessions();
          logger.debug(
            `[DAEMON RUN] Promoted recovered pending spawn to session ${sessionId} (pid ${reporter.hostPid})`,
          );
        } else if (promotion.reason === 'pid-reused') {
          // The pending record belongs to the process that previously owned
          // this PID. Release it before orphan adoption or its sentinel owner
          // would permanently block the actual reporter now using the PID.
          releaseRecoveredPendingAfterPidReuse(reporter.hostPid);
        }
      }
      if (!trackedSession) {
        // A session we don't know about is reporting to us: it outlived the
        // daemon that spawned it (version upgrade, crash, lost state file) and
        // found us by re-reading daemon.state.json. Dropping the report leaves
        // it untracked forever — no reaper iterates anything but this map, so
        // not even the absolute idle cut would ever reach it.
        trackedSession = adoptOrphanSession(sessionId, reporter?.hostPid);
        if (!trackedSession) {
          return;
        }
      }

      if (!runtimeReportBelongsToTrackedProcess(trackedSession.pid, reporter?.hostPid)) {
        logger.debug(
          `[DAEMON RUN] Ignoring runtime report for ${sessionId} from stale pid ${reporter?.hostPid}`,
        );
        return;
      }

      const prev = trackedSession.runtime;
      if (!shouldAcceptSessionRuntimeReport(prev?.reportSeq, runtime.reportSeq)) {
        return;
      }
      const lastUserInteractionAt = mergeCumulativeRuntimeCounter(
        prev?.lastUserInteractionAt,
        runtime.lastUserInteractionAt,
      );
      const lastTurnEndAt = mergeCumulativeRuntimeCounter(prev?.lastTurnEndAt, runtime.lastTurnEndAt);
      const assistantTurns = mergeCumulativeRuntimeCounter(prev?.assistantTurns, runtime.assistantTurns);
      const providerTokens = mergeCumulativeRuntimeCounter(prev?.providerTokens, runtime.providerTokens);
      // Sticky once set: a conversation that ever launched a background job
      // stays exempt from the turn-end reap for the rest of its life.
      const launchedBackgroundJob = runtime.launchedBackgroundJob || prev?.launchedBackgroundJob;
      // Monotonic: a delayed or older-CLI report must never move the resume
      // skip baseline backwards.
      const lastProcessedSeq = runtime.lastProcessedSeq !== undefined || prev?.lastProcessedSeq !== undefined
        ? Math.max(runtime.lastProcessedSeq ?? 0, prev?.lastProcessedSeq ?? 0)
        : undefined;
      const mode = runtime.mode ?? prev?.mode;
      const terminalScreen = runtime.terminalScreen ?? prev?.terminalScreen;
      trackedSession.runtime = {
        ...(runtime.reportSeq !== undefined ? { reportSeq: runtime.reportSeq } : {}),
        thinking: runtime.thinking ?? prev?.thinking ?? false,
        hasOpenToolCall: runtime.hasOpenToolCall ?? prev?.hasOpenToolCall ?? false,
        pendingUserInput: runtime.pendingUserInput ?? prev?.pendingUserInput ?? false,
        ...(lastUserInteractionAt !== undefined ? { lastUserInteractionAt } : {}),
        ...(lastTurnEndAt !== undefined ? { lastTurnEndAt } : {}),
        ...(assistantTurns !== undefined ? { assistantTurns } : {}),
        ...(providerTokens !== undefined ? { providerTokens } : {}),
        ...(launchedBackgroundJob ? { launchedBackgroundJob } : {}),
        ...(lastProcessedSeq !== undefined ? { lastProcessedSeq } : {}),
        ...(mode !== undefined ? { mode } : {}),
        ...(terminalScreen !== undefined ? { terminalScreen } : {}),
        updatedAt: runtime.updatedAt,
      };
      autonomousQualityGateRegistry.noteSessionRuntime(sessionId, {
        idle: !trackedSession.runtime.thinking
          && !trackedSession.runtime.hasOpenToolCall
          && !trackedSession.runtime.pendingUserInput,
        userInput: lastUserInteractionAt !== undefined
          && lastUserInteractionAt !== prev?.lastUserInteractionAt,
        turns: trackedSession.runtime.assistantTurns,
        tokens: trackedSession.runtime.providerTokens,
        lastTurnEndAt: trackedSession.runtime.lastTurnEndAt,
      });
      // The same merged report, on the managed receipt (L1b). Verified above
      // against the tracked process, whose pid is the receipt's identity.
      managedNoteSessionRuntime?.(sessionId, trackedSession.pid, {
        ...(trackedSession.runtime.assistantTurns !== undefined ? { assistantTurns: trackedSession.runtime.assistantTurns } : {}),
        ...(trackedSession.runtime.lastTurnEndAt !== undefined ? { lastTurnEndAt: trackedSession.runtime.lastTurnEndAt } : {}),
        thinking: trackedSession.runtime.thinking ?? false,
        hasOpenToolCall: trackedSession.runtime.hasOpenToolCall ?? false,
        pendingUserInput: trackedSession.runtime.pendingUserInput ?? false,
      });

      // The record names the provider conversation once the session does (withReportedProviderIdentity).
      const metadata = trackedSession.happySessionMetadataFromLocalWebhook;
      const identified = metadata ? withReportedProviderIdentity(metadata, runtime.providerIdentity) : null;
      if (identified) trackedSession.happySessionMetadataFromLocalWebhook = identified;
      // The cursor only exists in memory until something writes it. A daemon
      // killed without its clean-stop handlers takes it to the grave and the
      // session can never be resumed — see persistResumeCursorIfDue.
      persistResumeCursorIfDue(trackedSession, identified !== null);
    };

    let resolveManagedAiCredentialEnvironment = async (
      _agent: string | undefined,
      _selection?: AiAuthSelection,
      _recorded?: SetupTokenBinding,
    ): Promise<Record<string, string>> => ({});

    let launchManagedAiCredentialSession = async <T>(_env: Record<string, string>, start: () => T | Promise<T>): Promise<T> => start();
    /** Set once the AI credential runtime exists: a bound session's end retries a group-sync removal deferred for it. */
    let releaseSetupTokenAccounts = (_managedAccountIds: string[]): void => {};

    const launchReadiness = createLaunchReadinessGate();
    if (residentModulesEnabled({ platform: process.platform, versions: process.versions, env: process.env,
      hasRegisterHooks: 'registerHooks' in moduleApi && typeof moduleApi.registerHooks === 'function',
      linuxSeccompFilter: process.platform === 'linux' && bundledSeccompFilterPresent(projectPath()) })) {
      residentModules = startResidentModuleHost(projectPath());
    }
    const ownsUnresolvedJob = (pid: number) => standaloneWindows?.owner.ownsRoot(pid) ?? false;

    // Spawn a new session (sessionId reserved for future --resume functionality)
    // Execution machine H only: per-session Agent Browser grants via the Runtime broker.
    // A corrupt revocation queue disables browser grants (fail closed) and is left for repair.
    let browserTaskBroker: BrowserTaskSessionBroker | undefined;
    // Attentions for live Chat(beta) run-once turns, delivered by resuming the session at its exit.
    const heldBrowserAttentions = createHeldBrowserAttentions();
    try {
      browserTaskBroker = createBrowserTaskSessionBroker(process.env, undefined, {
        pendingRevocationsFile: join(configuration.happyHomeDir, 'browser-task-revocations.json'),
      });
    } catch (error) {
      logger.warn(`[DAEMON RUN] Browser task broker disabled: ${error instanceof Error ? error.message : 'unknown error'}`);
    }
    let stopBrowserTaskReconciliation = startBrowserTaskReconciliation(browserTaskBroker);
    // Single-user Mac/Windows PC: the runtime Desktop configures for this user and machine after sign-in,
    // picked up without a restart. An installer-managed host (its own broker) keeps its configuration.
    let personalBrowserNative: NativeBrokerRequestOptions | undefined;
    let onPersonalBrowserActive: ((native: NativeBrokerRequestOptions) => void) | undefined;
    /** Set once the machine sync client exists; an activation before that is published with the first metadata check. */
    let publishAgentBrowserCapability: (() => void) | undefined;
    let browserNativeDeviceSigner: BrowserNativeDeviceSigner | undefined;
    let stageChatAttachmentLaunch: ((input: ChatAttachmentLaunch) => Promise<string | null>) | undefined;
    let personalDesktopLogin: DesktopBrowserLoginDescriptor | undefined;
    const personalBrowserWatch = browserTaskBroker || process.env.HAPPY_BROWSER_TASK_RUNTIME_URL ? undefined : watchPersonalBrowserRuntime({
      desktopLogin: () => personalDesktopLogin,
      deviceProof: async request => {
        if (!browserNativeDeviceSigner) throw new Error('NATIVE_DEVICE_APPROVAL_REQUIRED');
        return browserNativeDeviceSigner(request);
      },
      machineId, studioOrigin: readTrustedStudioOrigin(process.env), token: () => credentials.token, log: (message) => logger.warn(message),
      activate: (runtime) => {
        let broker: BrowserTaskSessionBroker | undefined;
        try {
          broker = createBrowserTaskSessionBroker(process.env, undefined, {
            native: runtime.native, pendingRevocationsFile: join(configuration.happyHomeDir, 'browser-task-revocations.json'),
          });
        } catch (error) {
          logger.warn(`[DAEMON RUN] Personal browser broker disabled: ${error instanceof Error ? error.message : 'unknown error'}`);
        }
        if (!broker) return false;
        Object.assign(process.env, runtime.sessionEnv);
        // A runtime that keeps restarting re-activates every few seconds; each replaced broker must stop retrying.
        browserTaskBroker?.close(broker);
        browserTaskBroker = broker;
        stopBrowserTaskReconciliation();
        stopBrowserTaskReconciliation = startBrowserTaskReconciliation(broker);
        personalBrowserNative = runtime.native;
        onPersonalBrowserActive?.(runtime.native);
        publishAgentBrowserCapability?.();
        logger.debug('[DAEMON RUN] Personal browser runtime activated');
        return true;
      },
    });
    const reportBrowserTaskRevokeFailure = (error: unknown): void => {
      logger.warn(`[DAEMON RUN] ${error instanceof Error ? error.message : 'Browser task revocation failed'}`);
    };

    let machineRotation: ReturnType<typeof createMachineRotationResolver<MachineSetupTokenRuntime>> | null = null;
    let sharedMachineScope = async (): Promise<string | null> => null;
    const pendingMachineStarts = new Set<string>();
    const ownedStartGuard = createOwnedStartGuard();
    // Only the journal-backed host can mark this exact options object; RPC/env cannot bypass manual admission.
    const contextOwnedChildren = new WeakMap<SpawnSessionOptions, (child: import('node:child_process').ChildProcess) => void>();
    const manualWorkspaceChildren = new Map<number, ReturnType<typeof observeWorkspaceContextChild>>();
    const observedWorkspaceExit = { foregroundDrained: true, backgroundDrained: true, providerExitedCleanly: true, writeProducersDrained: true };
    // The same admission boundary protects native runs and every host workspace producer.
    const contextWorkspace = contextIsolationHostEnabled
      ? createAutomationContextWorkspace({ home: configuration.happyHomeDir, isTracked: async roots => {
        try {
          const requested = await canonicalWorkspaceAdmissionRoots(roots);
          const contains = (parent: string, child: string) => {
            const tail = relative(parent, child);
            return tail === '' || tail !== '..' && !tail.startsWith('..' + sep) && !isAbsolute(tail);
          };
          for (const tracked of pidToTrackedSession.values()) {
            const directories = [tracked.directory, tracked.happySessionMetadataFromLocalWebhook?.path]
              .filter((directory): directory is string => !!directory);
            if (!directories.length) return 'unconfirmed';
            directories.push(...readAdditionalDirectoriesEnvironment(tracked.agentEnvironment ?? {}));
            for (const directory of await canonicalWorkspaceAdmissionRoots(directories, false)) {
              if (requested.some(root => contains(root, directory) || contains(directory, root))) {
                const owner = manualWorkspaceChildren.get(tracked.pid);
                if (!owner || !await owner.drain(new AbortController().signal)) return true;
              }
            }
          }
          return false;
        } catch {
          logger.warn('[automation-context] Tracked workspace identity unconfirmed');
          return 'unconfirmed';
        }
      } }) : null;
    const manualPreparationRoots = async (roots: string[]) => Promise.all(roots.map(async root => {
      let candidate = resolve(root);
      while (true) {
        try { return await fs.realpath(candidate); }
        catch (error) {
          const parent = dirname(candidate);
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || parent === candidate) throw error;
          candidate = parent;
        }
      }
    }));
    const ownedMachineLaunches = new WeakMap<SpawnSessionOptions, Awaited<ReturnType<MachineSetupTokenRuntime['prepareLaunch']>>>();
    const channelSessionKeys = new WeakMap<SpawnSessionOptions, { key: Uint8Array; wrapped: Uint8Array }>();
    /** The runtime of an existing machine-rotation launch; recovery never depends on new issuance being accepted. */
    const machineRuntimeFor = async (companyId: string): Promise<MachineSetupTokenRuntime> => {
      const runtime = await machineRotation?.runtime(companyId);
      if (!runtime) throw new MachineRotationError('CONFIGURATION_REQUIRED');
      return runtime;
    };
    /** A channel launch decides rotation once, before its session key is staged; spawnSession reuses that decision. */
    const channelRotationRuntimes = new WeakMap<SpawnSessionOptions, MachineSetupTokenRuntime>();
    /**
     * aplus specs/shared-machine-server-signing Phase 3c — the runtime a new shared-machine launch rotates with, or
     * null when it runs the current way. On by default; the reason is logged whenever it is not used, and nothing about
     * the decision (an unresolved assignment, Studio unreachable) fails the launch.
     */
    const machineRotationFor = async (options: SpawnSessionOptions): Promise<MachineSetupTokenRuntime | null> => {
      if (options.agentPlan) return null;
      const chosen = channelRotationRuntimes.get(options);
      if (chosen) return chosen;
      const runtime = await chooseLaunchRotation({
        managedClaude: (!options.agent || options.agent === 'claude') && honorsManagedAiCredentials(options.aiAuthSelection, Boolean(options.agentPlan)),
        // An endpoint launch spends no company account either: rotation would reserve one before the selection is verified.
        explicitUserGrant: options.aiAuthSelection?.kind === 'claude-setup-token' || options.aiAuthSelection?.kind === 'org-endpoint' || options.aiAuthSelection?.kind === 'personal-endpoint',
        precreatedSession: !!options.reconnectEnvironment,
        resolver: machineRotation, scope: sharedMachineScope,
        log: (reason, unexpected) => {
          if (unexpected) logger.warn(`[machine-rotation] new launch runs without machine rotation: ${reason}`);
          else logger.debug(`[machine-rotation] new launch runs without machine rotation: ${reason}`);
        },
      });
      if (runtime) for (const recovered of await runtime.recoverLaunches()) sessionIdToFinishedSession.set(recovered.happySessionId!, recovered);
      return runtime;
    };
    const authenticatedAccountId = async (token: string): Promise<string> => {
      const response = await fetch(`${configuration.serverUrl}/v1/account/profile`, { headers: { Authorization: `Bearer ${token}` },
        redirect: 'error', signal: AbortSignal.timeout(15000) });
      if (!response.ok) throw new MachineRotationError('FORBIDDEN');
      const value = await response.json() as { id?: unknown };
      if (typeof value.id !== 'string' || !value.id || value.id.length > 128) throw new MachineRotationError('FORBIDDEN');
      return value.id;
    };

    let orgSubagent: ReturnType<typeof createOrgSubagentRuntime> | undefined;
    const applyManualPersonal = createManualPersonalSpawn(readTrustedStudioOrigin(process.env), machineId);
    // aplus specs/org-llm-endpoints r2 — tells Studio an endpoint session started, and asks it before a resume rebuilds one.
    const orgEndpointStudio = createOrgLlmEndpointStudioClient({
      studioOrigin: readTrustedStudioOrigin(process.env), bearer: () => credentials.token, fetch, warn: (message) => logger.warn(message),
    });
    // r3: a start report Studio never took stays pending in the session's record and is sent again before a resume.
    const orgEndpointStartReports = createOrgEndpointStartReporter({
      send: (report) => orgEndpointStudio.reportSessionStarted(report),
      readEnvironment: (sessionId) => findTrackedSessionById(sessionId)?.agentEnvironment,
      writeEnvironment: (sessionId, agentEnvironment) => {
        const tracked = findTrackedSessionById(sessionId);
        if (tracked) tracked.agentEnvironment = agentEnvironment;
        const saved = readPersistedSessions()[sessionId];
        if (saved) persistSession(sessionId, { ...saved, agentEnvironment, savedAt: Date.now() });
      },
      warn: (message) => logger.warn(message),
    });
    /** Metadata of a session the daemon creates before its child starts (owned and work machine launches). */
    const daemonCreatedSessionMetadata = (options: SpawnSessionOptions): Metadata => ({ path: options.directory, host: os.hostname(),
      version: packageJson.version, os: os.platform(), machineId,
      homeDir: os.homedir(), happyHomeDir: configuration.happyHomeDir, happyLibDir: projectPath(), happyToolsDir: join(projectPath(), 'tools', 'unpacked'),
      flavor: options.agent ?? 'claude', startedFromDaemon: true, startedBy: 'daemon', lifecycleState: 'running', lifecycleStateSince: Date.now(),
      // T4RT-03: an owned session's creator and source, as a legacy child records them.
      ...ownedSessionAuthorship(options),
      // What the child advertises at every start, for a client that writes the first message before the child is up.
      ...capabilitiesBeforeStart(options.agent ?? 'claude') });
    const persistDaemonCreatedSession = async (session: Session) => {
      // Rotation has already persisted its execution binding; retain that trusted resume state.
      const prior = readPersistedSessions()[session.id];
      return persistSessionDurably(session.id, { ...prior, encryptionKey: encodeBase64(session.encryptionKey), encryptionVariant: session.encryptionVariant,
        seq: session.seq, metadataVersion: session.metadataVersion, agentStateVersion: session.agentStateVersion, metadata: session.metadata,
        savedAt: Date.now(), lastProcessedSeq: 0 });
    };
    type WorkspaceLaunchObservation = { submitted: boolean; tracked: boolean; exitObserved?: boolean;
      onObservedExit?: () => Promise<void>; onUnconfirmedExit?: () => Promise<void> };
    const spawnSessionUnchecked = async (
      options: SpawnSessionOptions,
      trustedMcpContext?: AutomationMcpSpawnContext,
      workspaceLaunch?: WorkspaceLaunchObservation,
    ): Promise<SpawnSessionResult> => {
      if (!launchReadiness.isReady()) return { type: 'error', errorMessage: 'Daemon is initializing; retry the launch shortly' };
      if (standaloneWindows && (!standaloneWindows.owner.acceptingLaunches || !acceptsStandaloneWindowsProvider(options.agent))) {
        return { type: 'error', errorMessage: 'Windows trial launch is closed or this provider is unsupported' };
      }
      // Spawn options can contain the encrypted one-use envelope as well as
      // unrelated project secrets. Log only routing metadata so neither the
      // envelope nor a client-supplied plaintext grant becomes replayable log
      // material while DEBUG is enabled.
      logger.debug(
        `[DAEMON RUN] Spawning session agent=${options.agent} directory=${options.directory}`
        + ` callerGrant=${trustedMcpContext ? 'automation' : options.mcpCallerGrantEnvelope ? 'envelope' : 'absent'}`,
      );

      // A spawn that continues a conversation (a fork, a session-gone continuation, a move to another machine) of an
      // organization LLM endpoint session would carry what was said there to another model source (org-llm-endpoints r3).
      // Before anything is created: nothing of a refused spawn should exist.
      const endpointParentRefusal = options.parentSessionId || options.resumeClaudeSessionId
        ? orgEndpointParentRefusal({
          ...(options.parentSessionId ? { parentSessionId: options.parentSessionId } : {}),
          ...(options.resumeClaudeSessionId ? { resumeClaudeSessionId: options.resumeClaudeSessionId } : {}),
          records: readPersistedSessions(), projectDir: getProjectPath(options.directory),
        })
        : undefined;
      if (endpointParentRefusal) return { type: 'error', errorMessage: endpointParentRefusal };

      // Lesson eligibility uses the registered daemon machine, not an optional RPC field.
      const { directory, sessionId, approvedNewDirectoryCreation = true } = options;
      let directoryCreated = false;

      try {
        await fs.access(directory);
        logger.debug(`[DAEMON RUN] Directory exists: ${directory}`);
      } catch (error) {
        logger.debug(`[DAEMON RUN] Directory doesn't exist, creating: ${directory}`);

        // Check if directory creation is approved
        if (!approvedNewDirectoryCreation) {
          logger.debug(`[DAEMON RUN] Directory creation not approved for: ${directory}`);
          return {
            type: 'requestToApproveDirectoryCreation',
            directory
          };
        }

        try {
          await fs.mkdir(directory, { recursive: true });
          logger.debug(`[DAEMON RUN] Successfully created directory: ${directory}`);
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

          logger.debug(`[DAEMON RUN] Directory creation failed: ${errorMessage}`);
          return {
            type: 'error',
            errorMessage
          };
        }
      }

      let preparedMachineSessionId: string | undefined;
      let stagedDeferredContinuationContextFile: string | undefined;
      let browserTaskRegistration: BrowserTaskRegistration | undefined;
      const releaseBrowserTaskRegistration = async (): Promise<void> => {
        const registration = browserTaskRegistration;
        browserTaskRegistration = undefined;
        if (registration) await browserTaskBroker?.revoke({ registrationId: registration.registrationId }).catch(reportBrowserTaskRevokeFailure);
      };
      const cleanupStagedDeferredContinuationContext = (): void => {
        if (!stagedDeferredContinuationContextFile) return;
        const file = stagedDeferredContinuationContextFile;
        stagedDeferredContinuationContextFile = undefined;
        removeDeferredContinuationContextFile(file);
      };

      let personalLeaseEnvironment: Record<string, string> | undefined;
      try {
        const additionalDirectoryResult = await prepareAdditionalDirectories({
          requested: options.additionalDirectories,
          primaryDirectory: directory,
          allowedRoot: resolveDaemonAllowedRoot(process.env, os.homedir()),
          approvedRoots: resolveDaemonApprovedRoots(process.env, configuration.happyHomeDir)?.(),
        });
        let launchMcp: PreparedLaunchMcpServers | undefined;
        let chatAttachmentLaunch: ChatAttachmentLaunchBinding | undefined;
        let appliedPersonalEndpoint: ReturnType<typeof personalEndpointMarker>;
        // Set once the managed environment is resolved; stays undefined for every selection but `org-endpoint`.
        let appliedOrgLlmEndpoint: { bindingId: string; targetId: string } | undefined;
        // A warm app session's launch capability and project, registered once its session id exists.
        let appWarmLaunch: { launchToken: string; projectId: string | null } | undefined;
        const finishSpawn = async (
          spawn: Promise<SpawnSessionResult>,
          appliedAiAuthSource?: AiAuthSource,
        ): Promise<SpawnSessionResult> => {
          try {
            const result = await spawn;
            if (result.type !== 'success') {
              cleanupStagedDeferredContinuationContext();
            }
            // The Happy session id exists only now; an unbound registration never issues a grant.
            // Attribute the registration to the session's host pid, never to this restartable daemon.
            if (browserTaskRegistration && !(result.type === 'success'
              && await browserTaskBroker?.bind(browserTaskRegistration.registrationId, result.sessionId,
                Array.from(pidToTrackedSession.values()).find((session) => session.happySessionId === result.sessionId)?.pid))) {
              await releaseBrowserTaskRegistration();
            }
            if (result.type !== 'success') {
              return result;
            }
            personalLeaseEnvironment = undefined; // The confirmed child now owns release.
            if (appWarmLaunch) appWarmTurnGrants.register(result.sessionId, appWarmLaunch);
            const launchMcpDropped = await launchMcp?.report();
            if (chatAttachmentLaunch &&
                !launchMcpDropped?.some(entry => entry.name === CHAT_ATTACHMENT_MCP_NAME)) {
              chatAttachmentExecutions.record(result.sessionId, options.agent ?? 'claude', appliedAiAuthSource, chatAttachmentLaunch);
            }
            const withAuthSource: SpawnSessionResult = appliedAiAuthSource === undefined
              ? result
              : { ...result, appliedAiAuthSource, ...(appliedPersonalEndpoint ? { personalLlmEndpoint: appliedPersonalEndpoint } : {}) };
            const withEndpoint: SpawnSessionResult = { ...withAuthSource, ...(appliedOrgLlmEndpoint ? { appliedOrgLlmEndpoint } : {}) };
            // Not awaited, never fails the spawn: the session already runs, and Studio learns of it on its own clock.
            if (appliedOrgLlmEndpoint && !readPersistedSessions()[result.sessionId]?.agentEnvironment?.[ORG_SUBAGENT_OPERATION_ENV])
              void orgEndpointStartReports.reportAfterSpawn(result.sessionId, appliedOrgLlmEndpoint);
            const reported: SpawnSessionResult = launchMcpDropped ? { ...withEndpoint, launchMcpDropped } : withEndpoint;
            if (options.additionalDirectories === undefined) return reported;
            return {
              ...reported,
              additionalDirectories: {
                version: 1,
                accepted: additionalDirectoryResult.accepted,
                skipped: additionalDirectoryResult.skipped,
              },
            };
          } catch (error) {
            cleanupStagedDeferredContinuationContext();
            await releaseBrowserTaskRegistration();
            throw error;
          } finally { if (preparedMachineSessionId) pendingMachineStarts.delete(preparedMachineSessionId); }
        };

        if (trustedMcpContext && options.mcpCallerGrantEnvelope) {
          return {
            type: 'error',
            errorMessage: 'MCP caller grant has conflicting trusted and envelope sources',
          };
        }
        // After the directory approval round trip, so asking for approval does not burn the one-use grant.
        const agentPlanLaunch = prepareAgentPlanLaunch({
          agentPlan: options.agentPlan,
          agent: options.agent,
          aiAuthSelection: options.aiAuthSelection,
          platform: process.platform,
          studioOrigin: readTrustedStudioOrigin(process.env),
          threadsDir: agentPlanThreadsDir(configuration.happyHomeDir),
          resumeClaudeSessionId: options.agent === 'claude' ? options.resumeClaudeSessionId : undefined,
          resumeCodexThreadId: options.agent === 'codex' ? options.resumeCodexThreadId : undefined,
          isPlanThread: (threadId) => isAgentPlanThread(agentPlanThreadsDir(configuration.happyHomeDir), threadId),
        }, agentPlanGrantConsumer);
        if (!agentPlanLaunch.ok) {
          return { type: 'error', errorMessage: `Agent plan grant rejected (${agentPlanLaunch.reason})` };
        }
        let mcpCallerGrant: string | undefined = trustedMcpContext?.mcpCallerGrant;
        let hasAuthoritativeProjectBinding = trustedMcpContext !== undefined;
        const mcpConfigProjectId = trustedMcpContext?.mcpConfigProjectId
          ?? options.mcpConfigProjectId?.trim()
          ?? null;
        if (options.mcpCallerGrantEnvelope) {
          const consumed = mcpCallerGrantConsumer.consume(
            options.mcpCallerGrantEnvelope,
            { projectId: mcpConfigProjectId },
          );
          if (!consumed.ok) {
            return {
              type: 'error',
              errorMessage: `MCP caller grant rejected (${consumed.reason})`,
            };
          }
          mcpCallerGrant = consumed.grant;
          hasAuthoritativeProjectBinding = true;
        }
        if (options.bootstrapFiles) {
          await materializeSpawnBootstrapFiles(directory, options.bootstrapFiles);
        }
        if (options.axStep) {
          await persistExplicitStep(directory, options.axStep);
        }

        // Build environment variables for session spawning
        // Authentication tokens are resolved here

        // Resolve authentication token if provided
        const authEnv: Record<string, string> = {};
        if (options.token) {
          if (options.agent === 'codex') {

            // Create a temporary directory for Codex
            const codexHomeDir = tmp.dirSync();

            // Write the token to the temporary directory
            await fs.writeFile(join(codexHomeDir.name, 'auth.json'), options.token);

            // Set the environment variable for Codex
            authEnv.CODEX_HOME = codexHomeDir.name;
          } else { // Assuming claude
            authEnv.CLAUDE_CODE_OAUTH_TOKEN = options.token;
          }
        }

        // When the requesting user's Happy credentials are provided, write them
        // to a per-spawn access.key so the child CLI registers its session under
        // the user's account rather than inheriting the daemon's credentials
        // from ~/.happy-dev/access.key.
        let stagedUserHomeDir: string | undefined;
        if (options.happyToken && options.happySecret) {
          // Pass our own daemon.state.json so the staged home still lets the
          // child find this daemon's HTTP port for its startup webhook —
          // HAPPY_HOME_DIR relocates that lookup too, not just access.key.
          const { homeDir } = await stageUserCredentials(
            options.happyToken,
            options.happySecret,
            configuration.daemonStateFile,
            { machineControl: configuration.machineControl },
          );
          authEnv.HAPPY_HOME_DIR = homeDir;
          stagedUserHomeDir = homeDir;
          logger.debug(`[DAEMON RUN] User credentials staged at ${homeDir}/access.key`);
        }

        // `machine-personal` 은 이 머신의 자기 로그인을 고른 것이다. 관리 자격을
        // 해석해 두면 overlayManagedCredentialEnvironment 가 마지막에 덮어 항상
        // 이긴다 — 그래서 해석 자체를 하지 않는다.
        // Who asked for the session, recorded once as metadata `source` (aplus-dev-studio
        // specs/session-source-metadata). Malformed values are dropped, never stored.
        const sessionSource = normalizeSessionSource(options.sessionSource);
        const credentialStartedAt = Date.now();
        let preparedMachineLaunch = ownedMachineLaunches.get(options);
        const machineRotationRuntime = preparedMachineLaunch ? null : await machineRotationFor(options);
        if (machineRotationRuntime) {
          const ownerCredentials = stagedUserHomeDir
            ? parseCredentials(JSON.parse(await fs.readFile(join(stagedUserHomeDir, 'access.key'), 'utf8')))
            : credentials;
          if (!ownerCredentials) throw new MachineRotationError('FORBIDDEN');
          const ownerApi = await ApiClient.create(ownerCredentials);
          // A protected machine's daemon holds its device credential, not an account bearer: the binding names the account.
          const [ownerAccountId, machineOwnerAccountId] = executionBinding
            ? [executionBinding.accountId, executionBinding.accountId]
            : await Promise.all([authenticatedAccountId(ownerCredentials.token), authenticatedAccountId(credentials.token)]);
          preparedMachineLaunch = await machineRotationRuntime.prepareLaunch({ ownerAccountId, machineOwnerAccountId, userHomeDir: stagedUserHomeDir,
            metadata: { path: directory, host: os.hostname(), version: packageJson.version, os: os.platform(), machineId,
              homeDir: os.homedir(), happyHomeDir: stagedUserHomeDir ?? configuration.happyHomeDir, happyLibDir: projectPath(),
              happyToolsDir: join(projectPath(), 'tools', 'unpacked'), flavor: 'claude', startedFromDaemon: true, startedBy: 'daemon',
              lifecycleState: 'running', lifecycleStateSince: Date.now(),
              ...(options.createdByAccountId ? { createdBy: { accountId: options.createdByAccountId } } : {}),
              ...(options.delegatedFrom ? { delegatedFrom: options.delegatedFrom } : {}),
              ...(sessionSource ? { source: sessionSource } : {}) },
            createSession: input => ownerApi.getOrCreateSession({ ...input, dataKey: channelSessionKeys.get(options) }),
          });
        }
        if (preparedMachineLaunch) {
          preparedMachineSessionId = preparedMachineLaunch.session.id;
          pendingMachineStarts.add(preparedMachineSessionId);
        }
        const launchAuthorityEnvironment = options.aiAuthSelection?.kind === 'personal-endpoint'
          ? await personalEndpointEnvironment(options.agent, options.aiAuthSelection, machineId, 'start', { ...(mcpConfigProjectId ? { projectId: mcpConfigProjectId } : {}), ...(options.personalChatId ? { personalChatId: options.personalChatId } : {}) })
          : preparedMachineLaunch?.environment ?? (honorsManagedAiCredentials(options.aiAuthSelection, Boolean(options.agentPlan))
          ? await resolveManagedAiCredentialEnvironment(options.agent, options.aiAuthSelection)
          : {});
        if (options.aiAuthSelection?.kind === 'personal-endpoint') personalLeaseEnvironment = launchAuthorityEnvironment;
        const personalAnchor = readSetupTokenResumeSelection(launchAuthorityEnvironment)?.binding;
        const managedAiCredentialEnvironment = await applyManualPersonal(options.aiAuthSelection, launchAuthorityEnvironment,
          personalAnchor && !isMachineSetupTokenBinding(personalAnchor) ? personalAnchor : undefined);
        appliedOrgLlmEndpoint = readAppliedOrgLlmEndpoint(managedAiCredentialEnvironment);
        appliedPersonalEndpoint = personalEndpointMarker(managedAiCredentialEnvironment[PERSONAL_ENDPOINT_BINDING_ENV]);
        logger.debug(`[timing] spawn managed-credential-environment ${Date.now() - credentialStartedAt}ms`);
        let extraEnv: Record<string, string> = injectMcpCallerGrant(
          stripManagedCredentialConflicts(
            buildSpawnRequestEnvironment(authEnv, options.environmentVariables,
              { allowPocBrowserTaskEnv: process.env.HAPPY_BROWSER_POC_REQUEST_ENV === '1',
                ...(options.seedDefaultAgentGrant ? { defaultAgentRoot: directory } : {}) }),
            managedAiCredentialEnvironment,
          ),
          mcpCallerGrant,
          process.env.HAPPY_APLUS_MCP_CONFIG_URL,
          mcpConfigProjectId,
          options.expectedConnectors,
          'spawn',
        );
        extraEnv = injectCheckpointSpawnContext(extraEnv, undefined);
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
        if (options.resumeClaudeSessionId) {
          extraEnv.HAPPY_FORK_CLAUDE_SESSION_ID = options.resumeClaudeSessionId;
        }
        if (options.resumeCodexThreadId) {
          extraEnv.HAPPY_FORK_CODEX_THREAD_ID = options.resumeCodexThreadId;
        }
        // Requester identity and source for the new session's metadata.
        // Re-supplied on every spawn, not lineage — see NON_INHERITABLE_ENV.
        Object.assign(extraEnv, buildSessionRequesterEnv({
          createdByAccountId: options.createdByAccountId,
          createdByDisplayName: options.createdByDisplayName,
          sessionSource,
          delegatedFrom: options.delegatedFrom,
        }));
        // Names only: the runner tells the agent which of these reached it (specs/agent-harness-f1-cli-env-key-report).
        // A spawn that continues a conversation (recovery, fork) is a resumed process for the agent.
        extraEnv[ENV_KEY_REPORT_ENV] = encodeEnvKeyReport(buildEnvKeyReport({
          origin: options.resumeClaudeSessionId || options.resumeCodexThreadId ? 'resume' : 'spawn',
          requested: options.environmentVariables,
          forwarded: requestEnvironmentReachingSession(options.environmentVariables, managedAiCredentialEnvironment),
          isUnsafe: isUnsafeRequestKey,
        }));
        logger.debug(`[DAEMON RUN] Environment variable keys (before expansion) (${Object.keys(extraEnv).length}): ${Object.keys(extraEnv).join(', ')}`);

        // Expand ${VAR} references from daemon's process.env
        // This ensures variable substitution works in both tmux and non-tmux modes
        // Example: ANTHROPIC_AUTH_TOKEN="${Z_AI_AUTH_TOKEN}" → ANTHROPIC_AUTH_TOKEN="sk-real-key"
        extraEnv = expandEnvironmentVariables(extraEnv, process.env);
        logger.debug(`[DAEMON RUN] After variable expansion: ${Object.keys(extraEnv).join(', ')}`);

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
          logger.warn(`[DAEMON RUN] ${errorMessage}`);
          return {
            type: 'error',
            errorMessage
          };
        }
        /*
         * The state root and who injects lessons, in one place shared with the
         * resume path so the two cannot drift.
         *
         * Settings, the spending ledger and the review outcome live under the
         * daemon's home, so a session whose own `HAPPY_HOME_DIR` was relocated
         * for another user's credentials must still read them there.
         *
         * Ownership is decided now and fixed for the child's lifetime: the
         * host boots lazily, so "ready" moves during a session, and a marker
         * that followed it would either silence CML's native hook halfway
         * through or let both inject across the switch.
         */
        const lessonLaunch = await applyLessonLaunchEnvironment({
          environment: extraEnv,
          // The credential the child will actually authenticate with.
          callerToken: options.happyToken,
          daemonToken: credentials.token,
          daemonHomeDir: configuration.happyHomeDir,
          projectId: hasAuthoritativeProjectBinding ? mcpConfigProjectId : null,
          hasSessionAuthority: hasAuthoritativeProjectBinding && Boolean(mcpCallerGrant),
          eligible: Boolean(
            // A managed runtime loads no settings sources, so there is no
            // native hook to stand down and no account credential to be a
            // host with.
            managedIdentity.status !== 'active'
            && !standaloneWindows
            && lessonStudioOrigin
            && machineId,
          ),
          /*
           * Proof, not a prediction: the supervisor opens the project through
           * the same signed grant a turn would. A `null` here means the studio
           * refused, the key is missing or the store will not open — all of
           * which keep supported launches behind the host policy gate.
           */
          hostIsReady: async () => Boolean(
            mcpConfigProjectId && await lessonHosts.ensureOpen(mcpConfigProjectId),
          ),
        });
        logger.debug(`[lesson-host] owner=${lessonLaunch.decision.owner} (${lessonLaunch.decision.reason})`);
        extraEnv = lessonLaunch.environment;
        extraEnv = injectCheckpointSpawnContext(extraEnv, mcpConfigProjectId && hasAuthoritativeProjectBinding
          ? {
            projectId: mcpConfigProjectId,
            worktreeId: null,
            checkpointRoot: join(configuration.happyHomeDir, 'checkpoints'),
          }
          : undefined);
        // Managed credentials are already validated by the credential runtime.
        // Overlay them only after caller variable expansion so secret text such
        // as `${...}` is never interpreted as a daemon environment reference.
        extraEnv = overlayManagedCredentialEnvironment(
          extraEnv,
          managedAiCredentialEnvironment,
        );

        // Set after the caller's environment has been merged and expanded, so
        // an external RPC cannot switch it off by supplying the same key. The
        // caller's `HAPPY_MANAGED_` keys were already stripped upstream; this
        // is the daemon's own decision, taken from an internal spawn option
        // rather than anything the caller sent.
        //
        // It only turns on stricter delivery for this launch. It is not an
        // identity, and nothing may read it as one.
        const requireInitialPromptAck = options.requireInitialPromptAck === true;

        // Initial prompt (scheduled automations 등): 불투명한 사용자 텍스트라
        // 위의 ${VAR} 확장·검증을 통과시키면 안 된다 — 프롬프트 속 "${FOO}"는
        // 참조가 아니라 내용이다. 그래서 확장/검증 이후에 주입한다. tmux 경로와
        // 일반 경로 모두 extraEnv를 그대로 사용하므로 이 한 곳이면 충분하다.
        if (options.initialPrompt) {
          // 큰 프롬프트(AgentTask 리뷰는 diff 를 인라인한다)를 env 값으로 넘기면
          // Linux 의 단일 env 한도(MAX_ARG_STRLEN)에 걸려 spawn 이 E2BIG 으로
          // 죽는다. 한도 이상이면 파일로 넘기고 경로만 env 에 싣는다.
          const stagedPrompt = await stageInitialPromptEnvironment(options.initialPrompt);
          Object.assign(extraEnv, stagedPrompt.env);
          if (options.initialPromptLocalId) {
            extraEnv.HAPPY_INITIAL_PROMPT_LOCAL_ID = options.initialPromptLocalId;
          }
        }
        if (options.appendSystemPrompt !== undefined) {
          extraEnv.HAPPY_INITIAL_APPEND_SYSTEM_PROMPT = options.appendSystemPrompt;
        }
        // Channel host spawn: the daemon created this session and holds its key. Set after the
        // caller's environment was scrubbed of lineage and expanded, so only this internal option
        // can attach a child to an existing session.
        if (preparedMachineLaunch) Object.assign(extraEnv, preparedMachineLaunch.reconnectEnvironment);
        else if (options.reconnectEnvironment) Object.assign(extraEnv, options.reconnectEnvironment);
        else {
          // A protected machine's child cannot create a conversation; the daemon creates it with its device credential.
          const workMachineSession = await prepareWorkMachineNewSession({
            protectedMachine: !!workMachine, options, credentials, metadata: daemonCreatedSessionMetadata(options),
            persist: async session => (await persistDaemonCreatedSession(session)).status === 'committed',
          });
          if (workMachineSession.kind === 'refused') {
            logger.warn(`[DAEMON RUN] ${workMachineSession.errorMessage}`);
            return { type: 'error', errorMessage: workMachineSession.errorMessage };
          }
          if (workMachineSession.kind === 'created') Object.assign(extraEnv, workMachineSession.environment);
        }
        if (options.saycodeSystemPromptEnabled !== undefined) {
          extraEnv.HAPPY_INITIAL_SAYCODE_SYSTEM_PROMPT_ENABLED = String(
            options.saycodeSystemPromptEnabled,
          );
        }
        if (options.saycodePromptBlocks && Object.keys(options.saycodePromptBlocks).length > 0) {
          extraEnv.HAPPY_INITIAL_SAYCODE_PROMPT_BLOCKS = JSON.stringify(options.saycodePromptBlocks);
        }
        // Initial model/effort seed: 사용자 입력 문자열이므로 initialPrompt와
        // 같은 이유로 ${VAR} 확장·검증 이후에 주입한다. 소비(read+delete)는
        // 자식 CLI(runClaude/runCodex)가 정확히 한 번 수행한다.
        if (options.model) {
          extraEnv.HAPPY_INITIAL_MODEL = options.model;
        }
        if (options.effort) {
          extraEnv.HAPPY_INITIAL_EFFORT = options.effort;
        }
        // Plan descriptor and grant secret: after expansion, like every spawn seed, so the secret is never read
        // as a ${VAR} reference. The runner reads and deletes them; HAPPY_INITIAL_ never reaches Codex.
        Object.assign(extraEnv, agentPlanLaunch.environment);
        // Organization requirements: the project this spawn is for picks the last known good a runner
        // falls back to when Studio cannot answer (codexcli-org-requirements R16). A hint, never a grant.
        Object.assign(extraEnv, orgScopeHintEnvironment(mcpConfigProjectId));
        // Structured output: caller-supplied JSON, injected after expansion for the same reason.
        if (options.outputFormat) {
          Object.assign(extraEnv, outputFormatSeed(options.outputFormat));
        }
        // App profile (aplus agent-app-api T5): validated at the RPC boundary; the child fails rather than run without it.
        if (options.appProfile) {
          Object.assign(extraEnv, appProfileSeed(options.appProfile));
        }
        // A warm app session (aplus agent-app-session-prewarm): only with its profile, which the child checks again.
        if (options.appWarm && options.appProfile) {
          // The capability itself goes down a private pipe at spawn, never into the environment.
          appWarmLaunch = { launchToken: newAppWarmLaunchToken(), projectId: mcpConfigProjectId };
          Object.assign(extraEnv, appWarmSeed());
        }
        if (options.terminalAttach) extraEnv[TERMINAL_ATTACH_ENV] = '1';
        if (options.exitAfterFirstTurn) {
          extraEnv.HAPPY_AUTOMATION_RUN_ONCE = '1';
          // Captured into the session's agentEnvironment, so an attention resume keeps it.
          if (options.browserContinuation) extraEnv[BROWSER_CONTINUATION_ENV] = '1';
        }
        if (options.deferredContinuationContext) {
          const staged = await stageDeferredContinuationContext(
            options.deferredContinuationContext,
            configuration.happyHomeDir,
          );
          stagedDeferredContinuationContextFile = staged.file;
          extraEnv.HAPPY_DEFERRED_CONTINUATION_CONTEXT_FILE = staged.file;
        }
        if (additionalDirectoryResult.accepted.length > 0) {
          extraEnv.HAPPY_ADDITIONAL_DIRECTORIES = JSON.stringify(additionalDirectoryResult.accepted);
          mergeAdditionalDirectoriesIntoSandboxEnvironment(
            extraEnv,
            additionalDirectoryResult.accepted,
          );
        }
        replaceApprovedWriteRootsInEnvironment(extraEnv, resolveDaemonApprovedRoots(process.env, configuration.happyHomeDir)?.() ?? [], resolveSandboxTrustFloor(), os.userInfo().homedir);
        // A fork or recovery continues an existing conversation under a new session id: say which, so the
        // Runtime refuses a conversation of an earlier profile assignment.
        // Studio's session-user attestation (a new chat on a shared machine) goes to the broker only.
        const browserTaskSeed = browserTaskSpawnSeed(await browserTaskBroker?.register(browserTaskLineage(options), options.browserAttestation));
        browserTaskRegistration = browserTaskSeed.registration;
        // Session process only: the secret, or why there is none. It removes both from its env before spawning claude.
        Object.assign(extraEnv, browserTaskSeed.environment);
        // Desktop extension MCP servers (launchMcpServers.ts): a seed after expansion like the others, so a `${...}`
        // in a value is content. The organization's server names are looked up while the child starts.
        const requestedLaunchMcp = options.launchMcpServers;
        launchMcp = prepareLaunchMcpServers({
          request: requestedLaunchMcp?.servers[CHAT_ATTACHMENT_MCP_NAME]
            ? chatAttachmentLaunches.apply(requestedLaunchMcp,
                options.personalChatId && !mcpConfigProjectId
                  ? { targetKind: 'personal', targetId: options.personalChatId, agent: options.agent ?? 'claude' }
                  : mcpConfigProjectId && !options.personalChatId
                    ? { targetKind: 'project', targetId: mcpConfigProjectId, agent: options.agent ?? 'claude' }
                    : null, binding => { chatAttachmentLaunch = binding; })
            : requestedLaunchMcp,
          agent: options.agent ?? 'claude',
          lookupServerNames: async () => [
            ...await fetchAplusMcpServerNames(extraEnv, options.happyToken ?? credentials.token, machineId) ?? [],
            ...agentMcpServerNames(options.agent ?? 'claude', { env: { ...process.env, ...extraEnv }, homeDir: os.homedir(), cwd: directory }),
          ],
        });
        Object.assign(extraEnv, launchMcp.environment);

        // The plan grant is spent only now, once nothing else can refuse this spawn before a child is launched:
        // web-ui and Desktop retry a refused spawn (an unreadable MCP envelope after a key rotation) with the
        // same params, and that retry must not read as a replay.
        const agentPlanClaimRefusal = agentPlanLaunch.claim();
        if (agentPlanClaimRefusal) {
          return await finishSpawn(Promise.resolve({ type: 'error', errorMessage: `Agent plan grant rejected (${agentPlanClaimRefusal})` }));
        }

        // Isolated sessions must not inherit unrelated daemon credentials.
        const hasSandbox = extraEnv.HAPPY_PROJECT_SANDBOX_CONFIG !== undefined;
        const filterInheritedCredentials = shouldFilterSpawnCredentials({
          sandboxEnabled: hasSandbox,
          permissionMode: options.permissionMode,
          isolatedAutomation: options.filterInheritedCredentials,
        });
        const inheritedSpawnEnvironment = resolveInheritedSpawnEnvironment({
          agent: options.agent,
          env: process.env,
          filterCredentials: filterInheritedCredentials,
        });

        applySimulatorLaunch(extraEnv, {
          requested: options[simulatorLaunch] === true, managed: managedIdentity.status === 'active',
          writeScope: !!writeScopeRuntime, staged: !!stagedUserHomeDir, automation: !!trustedMcpContext,
        });

        // Get tmux session name from environment variables (now set by profile system)
        // Empty string means "use current/most recent session" (tmux default behavior)
        let tmuxSessionName: string | undefined = extraEnv.TMUX_SESSION_NAME;
        const tmuxSelection = selectTmuxSpawn({
          tmuxAvailable: !standaloneWindows && await isTmuxAvailable(),
          tmuxSessionName,
          ownerPipeRequired: ownedPipeOnlyLaunch?.(options) === true,
          contextOwned: contextOwnedChildren.has(options),
          appWarmLaunch: appWarmLaunch !== undefined,
        });
        let useTmux = tmuxSelection.useTmux;
        if (tmuxSelection.fallbackLog) logger.debug(tmuxSelection.fallbackLog);

        if (useTmux && tmuxSessionName !== undefined) {
          // Try to spawn in tmux session
          const sessionDesc = tmuxSessionName || 'current/most recent session';
          logger.debug(`[DAEMON RUN] Attempting to spawn session in tmux: ${sessionDesc}`);

          const tmux = getTmuxUtilities(tmuxSessionName);

          // Construct command for the CLI
          const cliPath = join(projectPath(), 'dist', 'index.mjs');
          // Determine agent command - support claude, codex, gemini, openclaw, opencode.
          const agent = resolveTmuxSpawnAgentCommand(options.agent);
          if (!agent) {
            return await finishSpawn(Promise.resolve({
              type: 'error',
              errorMessage: `Unsupported agent type: '${options.agent}'. Please update your CLI to the latest version.`
            }));
          }
          const resumeId = agent === 'claude'
            ? options.resumeClaudeSessionId
            : (agent === 'codex' ? options.resumeCodexThreadId : undefined);
          const resumeFragment = resumeId
            ? ` --resume ${shellescape(resumeId)}`
            : '';
          const permissionFragment = options.permissionMode
            ? ` --permission-mode ${shellescape(options.permissionMode)}`
            : ' --dangerously-skip-permissions';
          const fullCommand = `node --no-warnings --no-deprecation ${cliPath} ${agent} --happy-starting-mode remote --started-by daemon${permissionFragment}${resumeFragment}`;

          // Spawn in tmux with environment variables
          // IMPORTANT: Pass complete environment (process.env + extraEnv) because:
          // 1. tmux sessions need daemon's expanded auth variables (e.g., ANTHROPIC_AUTH_TOKEN)
          // 2. Regular spawn uses env: { ...process.env, ...extraEnv }
          // 3. tmux needs explicit environment via -e flags to ensure all variables are available
          const windowName = `happy-${Date.now()}-${agent}`;
          // Explicit agent auth and task callbacks are overlaid after inherited
          // credentials are filtered, so isolated tasks keep only what they need.
          const tmuxEnv = applyAppliedAiAuthSourceEnv(applyConfirmedPromptDeliveryFlag(
            buildManagedSessionSpawnEnvironment(
              inheritedSpawnEnvironment,
              extraEnv,
              managedAiCredentialEnvironment,
            ),
            requireInitialPromptAck,
          ), Object.keys(managedAiCredentialEnvironment).length > 0);
          // 최종 env 를 만든 **뒤** 선택과 대조한다. 어긋나면 대체하지 않고 멈춘다.
          const tmuxSelection = verifyAiAuthSelection(options.aiAuthSelection, tmuxEnv);
          if (tmuxSelection.rejection) {
            return await finishSpawn(Promise.resolve({
              type: 'error',
              errorMessage: tmuxSelection.rejection,
            }));
          }

          // tmux passes the environment as `new-window -e NAME=value` argv: the launch MCP seed goes by owner-only file.
          const tmuxLaunchMcp = stageLaunchMcpServersSeedFile(tmuxEnv, join(configuration.happyHomeDir, 'tmp'));
          const tmuxResult = await tmux.spawnInTmux([fullCommand], {
            sessionName: tmuxSessionName,
            windowName: windowName,
            cwd: directory
          }, tmuxLaunchMcp.environment, start => launchManagedAiCredentialSession(launchAuthorityEnvironment, () => {
            if (workspaceLaunch) workspaceLaunch.submitted = true;
            ownedStartGuard.submitted(options); return start();
          }));

          if (tmuxResult.success) {
            logger.debug(`[DAEMON RUN] Successfully spawned in tmux session: ${tmuxResult.sessionId}, PID: ${tmuxResult.pid}`);

            // Validate we got a PID from tmux
            if (!tmuxResult.pid) {
              throw new Error('Tmux window created but no PID returned');
            }

            // Create a tracked session for tmux windows - now we have the real PID!
            const agentEnvironment = captureSaycodeAgentEnvironment(tmuxEnv);
            const deferredContinuationContextFile = tmuxEnv.HAPPY_DEFERRED_CONTINUATION_CONTEXT_FILE;
            const trackedSession: TrackedSession = {
              startedBy: 'daemon',
              pid: tmuxResult.pid, // Real PID from tmux -P flag
              directory,
              tmuxSessionId: tmuxResult.sessionId,
              directoryCreated,
              userHomeDir: stagedUserHomeDir,
              ...(tmuxEnv.HAPPY_RECONNECT_SESSION_ID ? { resumeTargetSessionId: tmuxEnv.HAPPY_RECONNECT_SESSION_ID } : {}),
              ...(agentEnvironment ? { agentEnvironment } : {}),
              ...(deferredContinuationContextFile ? { deferredContinuationContextFile } : {}),
              ...(tmuxEnv[TERMINAL_ATTACH_ENV] === '1' ? { terminalAttach: true } : {}),
              ...(sharedMachineSetupTokenAccount(managedAiCredentialEnvironment) ? { sharedSetupTokenAccount: sharedMachineSetupTokenAccount(managedAiCredentialEnvironment) } : {}),
              message: directoryCreated
                ? `The path '${directory}' did not exist. We created a new folder and spawned a new session in tmux session '${tmuxSessionName}'. Use 'tmux attach -t ${tmuxSessionName}' to view the session.`
                : `Spawned new session in tmux session '${tmuxSessionName}'. Use 'tmux attach -t ${tmuxSessionName}' to view the session.`
            };

            // Add to tracking map so webhook can find it later
            recoveredPendingSpawnStartedAt.delete(tmuxResult.pid);
            pidToTrackedSession.set(tmuxResult.pid, trackedSession);
            sessionStartTimes.set(tmuxResult.pid, Date.now());
            persistTrackedSessions();

            if (workspaceLaunch) workspaceLaunch.tracked = true;

            return await finishSpawn(waitForSessionWebhook({
              pid: tmuxResult.pid,
              pidToAwaiter,
              label: '(tmux)',
              logger,
            }), tmuxSelection.appliedSource);
          } else {
            // An owned tmux dispatch may have succeeded despite a missing PID/ACK. Never launch a second child.
            if (ownedStartGuard.wasSubmitted(options)) return await finishSpawn(Promise.resolve({
              type: 'error', errorMessage: 'Owned tmux start outcome is unknown',
              ...(contextWorkspace ? { code: 'workspace-start-unconfirmed' } : {}),
            }));
            tmuxLaunchMcp.cleanup();
            logger.debug(`[DAEMON RUN] Failed to spawn in tmux: ${tmuxResult.error}, falling back to regular spawning`);
            useTmux = false;
          }
        }

        // Regular process spawning (fallback or if tmux not available)
        if (!useTmux) {
          logger.debug(`[DAEMON RUN] Using regular process spawning`);

          // Construct arguments for the CLI - support claude, codex, gemini,
          // openclaw, and opencode (opencode runs over ACP: `happy acp opencode`).
          const agentArgs = resolveRegularSpawnAgentArgs(options.agent);
          if (!agentArgs) {
            return await finishSpawn(Promise.resolve({
              type: 'error',
              errorMessage: `Unsupported agent type: '${options.agent}'. Please update your CLI to the latest version.`
            }));
          }
          const agentCommand = agentArgs[0];
          const args = [
            ...agentArgs,
            '--happy-starting-mode', 'remote',
            '--started-by', 'daemon',
            ...(options.permissionMode
              ? ['--permission-mode', options.permissionMode]
              : ['--dangerously-skip-permissions']),
          ];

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
          // scrub: 상속된 lineage env(HAPPY_RECONNECT_*/HAPPY_FORK*)가 새
          // 세션을 기존 세션에 재접속시키는 것을 차단. extraEnv 의 명시적
          // fork 값들은 scrub 이후에 덮어써져 그대로 전달된다.
          const spawnEnvironment = applyAppliedAiAuthSourceEnv(applyConfirmedPromptDeliveryFlag(
            buildManagedSessionSpawnEnvironment(
              inheritedSpawnEnvironment,
              extraEnv,
              managedAiCredentialEnvironment,
            ),
            requireInitialPromptAck,
          ), Object.keys(managedAiCredentialEnvironment).length > 0);
          // 최종 env 를 만든 **뒤** 선택과 대조한다. 어긋나면 대체하지 않고 멈춘다.
          const spawnSelection = verifyAiAuthSelection(options.aiAuthSelection, spawnEnvironment);
          if (spawnSelection.rejection) {
            return await finishSpawn(Promise.resolve({
              type: 'error',
              errorMessage: spawnSelection.rejection,
            }));
          }

          // Only the staged reader needs proof for an unselected, native CLI login.
          // This does not override provider choice, selection rejection or the child's usage ledger.
          let acknowledgedSource = spawnSelection.appliedSource;
          if (process.platform === 'win32' && chatAttachmentLaunch && acknowledgedSource === 'unknown'
            && !options.aiAuthSelection && !options.agentPlan && !preparedMachineLaunch && !Object.keys(managedAiCredentialEnvironment).length
            && !options.resumeClaudeSessionId && !options.resumeCodexThreadId) {
            const confirmed = await confirmAttachmentLogin(agentCommand, {
              env: spawnEnvironment, home: os.homedir(), cwd: directory,
              read: path => fs.readFile(path, 'utf8').catch(error => {
                if (error.code === 'ENOENT') return null;
                throw error;
              }),
              claude: async () => {
                const fromCli = createAttachmentRequire(join(projectPath(), 'package.json'));
                const fromSdk = createAttachmentRequire(fromCli.resolve('@anthropic-ai/claude-agent-sdk'));
                const exe = fromSdk.resolve(`@anthropic-ai/claude-agent-sdk-win32-${process.arch}/claude.exe`);
                return (await runAiCredentialCommand(exe, ['auth', 'status', '--json'], {
                  cwd: directory, environment: spawnEnvironment, maxOutputBytes: 32768, timeoutMs: 10000,
                })).stdout;
              },
              codex: async cwd => {
                const client = new CodexAppServerClient();
                try {
                  await client.connect();
                  return await client.hasPersonalSkillLogin(cwd);
                } finally { await client.disconnect(); }
              },
            });
            logger.debug(`[chat-attachment] native ${agentCommand} login confirmed=${confirmed}`);
            if (confirmed) acknowledgedSource = 'personal-subscription';
          }

          if (writeScopeRuntime && isSessionWriteScopeLaunch({ provider: agentCommand, userHomeDir: stagedUserHomeDir,
            sandboxConfig: spawnEnvironment.HAPPY_PROJECT_SANDBOX_CONFIG })) {
            spawnEnvironment.HAPPY_WRITE_SCOPE_SESSION = '1';
            spawnEnvironment.HAPPY_SANDBOX_POLICY_MODE = 'mandatory';
          }
          return await finishSpawn(spawnTrackedHappyProcess({
            onOwnedChild: contextOwnedChildren.get(options),
            onProcessSubmission: () => {
              if (workspaceLaunch) workspaceLaunch.submitted = true;
              ownedStartGuard.submitted(options);
            },
            onTracked: () => { if (workspaceLaunch) workspaceLaunch.tracked = true; },
            onWorkspaceExit: workspaceLaunch?.onObservedExit,
            onWorkspaceObservation: () => { if (workspaceLaunch) workspaceLaunch.exitObserved = true; },
            onWorkspaceUnconfirmed: workspaceLaunch?.onUnconfirmedExit,
            args,
            cwd: directory,
            env: spawnEnvironment,
            managedAiCredentialEnvironment,
            launchAuthorityEnvironment,
            ...(appWarmLaunch ? { appWarmLaunchToken: appWarmLaunch.launchToken } : {}),
            directoryCreated,
            message: directoryCreated ? `The path '${directory}' did not exist. We created a new folder and spawned a new session there.` : undefined,
            userHomeDir: stagedUserHomeDir,
          }), acknowledgedSource);
        }

        // This should never be reached, but TypeScript requires a return statement
        return await finishSpawn(Promise.resolve({
          type: 'error',
          errorMessage: 'Unexpected error in session spawning'
        }));
      } catch (error) {
        if (preparedMachineSessionId) pendingMachineStarts.delete(preparedMachineSessionId);
        cleanupStagedDeferredContinuationContext();
        await releaseBrowserTaskRegistration();
        const errorMessage = error instanceof Error ? error.message : String(error);
        logger.debug('[DAEMON RUN] Failed to spawn session:', error);
        return {
          type: 'error',
          errorMessage: `Failed to spawn session: ${errorMessage}`
        };
      } finally {
        if (personalLeaseEnvironment) await releasePersonalEndpointEnvironment(personalLeaseEnvironment).catch(() => logger.warn('[personal-llm] relay cleanup failed'));
      }
    };

    const spawnTrackedHappyProcess = async ({
      onOwnedChild,
      onProcessSubmission,
      onTracked,
      onWorkspaceExit,
      onWorkspaceObservation,
      onWorkspaceUnconfirmed,
      args,
      cwd,
      env,
      directoryCreated = false,
      message,
      userHomeDir,
      resumeTargetSessionId,
      managedAiCredentialEnvironment = {},
      launchAuthorityEnvironment = managedAiCredentialEnvironment,
      appWarmLaunchToken,
    }: {
      /** Internal dispatch evidence; never transported in provider env or RPC options. */
      onOwnedChild?: (child: import('node:child_process').ChildProcess) => void;
      onProcessSubmission?: () => void;
      onTracked?: () => void;
      onWorkspaceExit?: () => Promise<void>;
      onWorkspaceObservation?: () => void;
      onWorkspaceUnconfirmed?: () => Promise<void>;
      args: string[];
      cwd: string;
      env: NodeJS.ProcessEnv;
      directoryCreated?: boolean;
      message?: string;
      userHomeDir?: string;
      /**
       * Set for resume spawns, where the target session is known before the
       * child reports itself. Makes the child visible to hasLiveDaemonChild
       * from spawn onward instead of only after its session webhook lands.
       */
      resumeTargetSessionId?: string;
      managedAiCredentialEnvironment?: Record<string, string>;
      launchAuthorityEnvironment?: Record<string, string>;
      /** A warm app session's launch capability (appWarmTurnGrants.ts), for its private pipe. */
      appWarmLaunchToken?: string;
    }): Promise<SpawnSessionResult> => {
      if (standaloneWindows && (!standaloneWindows.owner.acceptingLaunches || !acceptsStandaloneWindowsLaunch(args))) {
        return { type: 'error', errorMessage: 'Windows trial launch is closed or this provider is unsupported' };
      }
      // Its launcher takes no extra pipe, so the launch capability could not reach the child (not advertised there).
      if (appWarmLaunchToken && standaloneWindows) return { type: 'error', errorMessage: 'A warm app session cannot start on this launcher' };
      const workspaceReservation = contextWorkspace && !onOwnedChild
        ? await contextWorkspace.beginManualLaunch([cwd, ...readAdditionalDirectoriesEnvironment(env)]) : null;
      if (workspaceReservation && !workspaceReservation.acquired) return manualLaunchRefusal(workspaceReservation);
      const workspaceLaunch = { submitted: false, tracked: false };
      let exitObserved = false;
      try {
      const residentDescriptor = ['claude', 'codex'].includes(args[0]) ? residentModules?.descriptor() : undefined;
      if (residentDescriptor) env = { ...env, [RESIDENT_MODULE_HOST_ENV]: residentDescriptor };
      // Owner contact (ownerContactSwitchOn): a one-time capability on one more private pipe; null leaves the launch unchanged.
      // The Windows launcher hands the root that pipe itself (specs/windows-owner-contact-pipe), so it is prepared first.
      const ownedSessionId = resumeTargetSessionId ?? env.HAPPY_RECONNECT_SESSION_ID;
      const owned = !ownedSessionId || !ownedLaunchLineage ? null
        : await ownedLaunchLineage(ownedSessionId).catch(() => 'unknown' as const);
      const ownerLaunch = callerLaunches?.prepareLaunch({ cwd, agentEnvironment: captureSaycodeAgentEnvironment(env), owned }) ?? null;
      const nativeOwnerLaunch = standaloneWindows ? ownerLaunch?.native() : undefined;
      // Native preparation creates a suspended root; authorize execution at resume below.
      const prepareStartedAt = Date.now();
      if (standaloneWindows) { workspaceLaunch.submitted = true; onProcessSubmission?.(); }
      const prepared = standaloneWindows ? await standaloneWindows.owner.prepare({ args, cwd,
        env: nativeOwnerLaunch ? { ...env, ...nativeOwnerLaunch.environment } : env, ownerContactFrame: nativeOwnerLaunch?.frame }) : undefined;
      if (prepared) logger.debug(`[timing] spawn windows-prepare ${Date.now() - prepareStartedAt}ms`);
      const scopeReports = env.HAPPY_WRITE_SCOPE_SESSION === '1' ? writeScopeRuntime?.prepareReports(resumeTargetSessionId) : undefined;
      // Protected/other providers keep their existing path; unknown writers retain custody.
      let standardWorkspace = false;
      try { standardWorkspace = !JSON.parse(env.HAPPY_PROJECT_SANDBOX_CONFIG ?? '{}').checkpointProtection; } catch { /* Existing startup validates malformed config. */ }
      const workspaceControlId = workspaceReservation?.acquired && !prepared && !scopeReports && (args[0] === 'codex' || args[0] === 'claude') && standardWorkspace
        ? randomUUID() : null;
      const appWarmPipe = appWarmLaunchToken ? appWarmLaunchPipe(appWarmLaunchToken) : null;
      const withLaunchPipes = (base: import('child_process').SpawnOptions['stdio']) => {
        const owner = ownerLaunch?.stdio(base ?? 'ignore') ?? { stdio: base, environment: {} };
        const warm = appWarmPipe?.stdio(owner.stdio ?? 'ignore');
        return warm ? { stdio: warm.stdio, environment: { ...owner.environment, ...warm.environment } } : owner;
      };
      // The caller grant goes on its own pipe: any same-user process can read a start environment.
      const grantLaunch = prepared ? null : prepareMcpCallerGrantPipe(env);
      const startupLogFileName = ownSpawnLogFileName('daemon-session-startup');
      const happyProcess = prepared?.childProcess ?? await launchManagedAiCredentialSession(launchAuthorityEnvironment,
        () => {
          const { stdio: launchStdio, environment: launchEnvironment } = withLaunchPipes(scopeReports ? ['ignore', 'ignore', 'ignore', 'pipe']
            : captureSpawnOutputStdio(startupLogFileName, `session ${resumeTargetSessionId ?? 'new'} from ${cwd}`));
          const { stdio, environment: grantEnvironment } = grantLaunch?.stdio(launchStdio ?? 'ignore') ?? { stdio: launchStdio, environment: {} };
          try {
            workspaceLaunch.submitted = true; onProcessSubmission?.();
            const childStdio: import('node:child_process').SpawnOptions['stdio'] = onOwnedChild || workspaceControlId
              ? [...(Array.isArray(stdio) ? stdio : [stdio ?? 'ignore', stdio ?? 'ignore', stdio ?? 'ignore']), 'ipc'] : stdio;
            const child = spawnHappyCLI(args, { cwd, detached: true, stdio: childStdio, env: { ...(grantLaunch?.env ?? env), ...scopeReports?.environment, ...launchEnvironment,
              ...grantEnvironment, ...(workspaceControlId ? { [WORKSPACE_CONTEXT_CONTROL_ENV]: workspaceControlId } : {}) } });
            // Written at once: the session blocks on this pipe at startup.
            grantLaunch?.attach(child);
            if (workspaceControlId && workspaceReservation?.acquired && child.pid) {
              const reservation = workspaceReservation, pid = child.pid;
              const owned = observeWorkspaceContextChild({ child, launchId: workspaceControlId, persist: async () => {
                // This spawn is detached: its root group also covers non-native helper children.
                const deadline = performance.now() + 5000;
                while (probeProcessGroup(pid).kind !== 'no-local-trace' && performance.now() < deadline) {
                  await new Promise(resolve => setTimeout(resolve, 20));
                }
                if (probeProcessGroup(pid).kind !== 'no-local-trace') throw new Error('WORKSPACE_ROOT_EXIT_UNCONFIRMED');
                if (!await reservation.finish({ submitted: true, tracked: true }, observedWorkspaceExit)) throw new Error('WORKSPACE_CUSTODY_UNCONFIRMED');
                await onWorkspaceExit?.();
              } });
              manualWorkspaceChildren.set(pid, owned);
              exitObserved = true; onWorkspaceObservation?.();
              void owned.closed.then(async confirmed => {
                if (manualWorkspaceChildren.get(pid) === owned) manualWorkspaceChildren.delete(pid);
                if (!confirmed) {
                  logger.warn('[workspace-context] Owned manual exit remains unconfirmed');
                  const results = await Promise.allSettled([reservation.retainUnconfirmed(), onWorkspaceUnconfirmed?.()]);
                  for (const result of results) if (result.status === 'rejected') {
                    logger.warn('[workspace-context] Unknown writer custody handoff unconfirmed', result.reason);
                  }
                }
              }).catch(error => logger.warn('[workspace-context] Manual exit custody observation failed', error));
            }
            onOwnedChild?.(child);
            return child;
          }
          finally { closeCapturedSpawnOutputStdio(stdio); }
        });
      scopeReports?.attach(happyProcess);
      // A suspended native root is bound before resume; its host reports only after it runs.
      if (!prepared) ownerLaunch?.attach(happyProcess);
      else if (prepared.ownerContact) nativeOwnerLaunch?.bind(prepared.pid, prepared.exit);
      if (appWarmPipe) {
        try { appWarmPipe.attach(happyProcess); }
        catch (error) { happyProcess.kill('SIGTERM'); throw error; }
      }
      const rootPid = prepared?.pid ?? happyProcess.pid;
      if (!rootPid) return { type: 'error', errorMessage: 'Failed to spawn Happy process - no PID returned' };
      if (managedAiCredentialEnvironment[PERSONAL_ENDPOINT_BINDING_ENV]) {
        try { await bindPersonalEndpointLease(managedAiCredentialEnvironment, rootPid); }
        catch (error) { if (prepared) prepared.cancelBeforeResume?.(); else happyProcess.kill('SIGTERM'); throw error; }
      }
      logger.debug(`[DAEMON RUN] Spawned session root PID ${rootPid}`);

      let resumed = false;
      try {
      const agentEnvironment = captureSaycodeAgentEnvironment(env);
      const deferredContinuationContextFile = env.HAPPY_DEFERRED_CONTINUATION_CONTEXT_FILE;
      const trackedSession: TrackedSession = {
        startedBy: 'daemon',
        pid: rootPid,
        directory: cwd,
        childProcess: happyProcess,
        directoryCreated,
        message,
        userHomeDir,
        ...((resumeTargetSessionId ?? env.HAPPY_RECONNECT_SESSION_ID) ? { resumeTargetSessionId: resumeTargetSessionId ?? env.HAPPY_RECONNECT_SESSION_ID } : {}),
        ...(agentEnvironment ? { agentEnvironment } : {}),
        ...(deferredContinuationContextFile ? { deferredContinuationContextFile } : {}),
        ...(env[TERMINAL_ATTACH_ENV] === '1' ? { terminalAttach: true } : {}),
        // What an account switch of this session must name (Saycode specs/shared-pc-session-account-continuation).
        ...(sharedMachineSetupTokenAccount(managedAiCredentialEnvironment) ? { sharedSetupTokenAccount: sharedMachineSetupTokenAccount(managedAiCredentialEnvironment) } : {}),
      };

      recoveredPendingSpawnStartedAt.delete(rootPid);
      pidToTrackedSession.set(rootPid, trackedSession);
      sessionStartTimes.set(rootPid, Date.now());
      persistTrackedSessions();

      workspaceLaunch.tracked = true;
      onTracked?.();

      if (prepared) {
        // Helper exit by itself is not root/Job proof. Preserve tracking on unknown evidence.
        void prepared.exit.catch(() => {
          logger.warn('[DAEMON RUN] Windows session exit remains unverified');
        });
      } else {
        happyProcess.on('exit', () => onChildExited(rootPid));
        happyProcess.on('error', () => onChildExited(rootPid));
      }
      const webhookCancellation = new AbortController();
      const webhook = waitForSessionWebhook({ pid: rootPid, pidToAwaiter, logger, signal: webhookCancellation.signal,
        ...(!prepared && !scopeReports ? { child: happyProcess, startupErrorDetail: () => readCapturedSpawnOutputTail(startupLogFileName) } : {}) });
      if (prepared) {
        try {
          if (!standaloneWindows?.owner.acceptingLaunches) throw new Error('Standalone launch frozen before resume');
          const resumeStartedAt = Date.now();
          await launchManagedAiCredentialSession(launchAuthorityEnvironment, () => prepared.resume()); resumed = true;
          logger.debug(`[timing] spawn windows-resume ${Date.now() - resumeStartedAt}ms`);
        }
        catch (error) { webhookCancellation.abort(); prepared.cancelBeforeResume?.(); throw error; }
      }
      return webhook;
      } finally { if (prepared && !resumed) prepared.cancelBeforeResume?.(); }

      } finally {
        if (workspaceReservation?.acquired) {
          await workspaceReservation.finish(workspaceLaunch);
          if (workspaceLaunch.submitted && !exitObserved) {
            try { await workspaceReservation.retainUnconfirmed(); }
            catch (error) { logger.warn('[workspace-context] Unobserved launch custody handoff unconfirmed', error); }
          }
        }
      }

    };

    const findTrackedSessionById = (happySessionId: string): TrackedSession | undefined => {
      for (const session of pidToTrackedSession.values()) {
        if (session.happySessionId === happySessionId) return session;
      }
      const finished = sessionIdToFinishedSession.get(happySessionId);
      if (finished) return finished;
      const saved = readPersistedSessions()[happySessionId];
      if (!saved) return undefined;
      const recovered: TrackedSession = { ...hydrateTrackedSessionFromPersisted(saved), startedBy: 'persisted', happySessionId, pid: 0 };
      sessionIdToFinishedSession.set(happySessionId, recovered);
      return recovered;
    };

    const preserveSessionForResume = (session: TrackedSession, reason: string): boolean => {
      // Precreated machine executions already have durable ownership/encryption even if the child
      // dies before its startup webhook. Keep that original staged identity and zero cursor.
      if (!session.happySessionId && session.resumeTargetSessionId) {
        const saved = readPersistedSessions()[session.resumeTargetSessionId];
        try {
          const binding = saved && readSetupTokenResumeSelection(saved.agentEnvironment)?.binding;
          if (saved && binding && isMachineSetupTokenBinding(binding) && binding.execution.sessionId === session.resumeTargetSessionId) {
            sessionIdToFinishedSession.set(session.resumeTargetSessionId, { ...hydrateTrackedSessionFromPersisted(saved),
              happySessionId: session.resumeTargetSessionId, startedBy: 'persisted', pid: 0 });
            return true;
          }
        } catch {
          // Preserve uncertain custody for explicit recovery; a corrupt record authorizes no launch.
          if (saved?.metadata.setupTokenRotation?.bindingVersion === 2) return true;
        }
      }
      // Silence here hid the whole 2026-08-15 failure: the reaper logged a clean
      // stop while this bailed, so nothing recorded that the session had just
      // been killed in a state no resume could recover from.
      if (!session.happySessionId || !session.encryption) {
        logger.debug(
          `[DAEMON RUN] Cannot preserve session ${session.happySessionId ?? `pid ${session.pid}`} for resume (${reason}):`
          + ` ${!session.happySessionId ? 'no session id' : 'no encryption data'}`,
        );
        return false;
      }

      sessionIdToFinishedSession.set(session.happySessionId, session);
      if (session.happySessionMetadataFromLocalWebhook) {
        persistSession(session.happySessionId, {
          encryptionKey: encodeBase64(session.encryption.encryptionKey),
          encryptionVariant: session.encryption.encryptionVariant,
          seq: session.encryption.seq,
          metadataVersion: session.encryption.metadataVersion,
          agentStateVersion: session.encryption.agentStateVersion,
          metadata: session.happySessionMetadataFromLocalWebhook,
          savedAt: Date.now(),
          userHomeDir: session.userHomeDir,
          lastProcessedSeq: session.runtime?.lastProcessedSeq ?? session.persistedLastProcessedSeq,
          agentEnvironment: session.agentEnvironment,
          deferredContinuationContextFile: session.deferredContinuationContextFile,
        });
      }
      logger.debug(`[DAEMON RUN] Preserved session ${session.happySessionId} for resume (${reason})`);
      return true;
    };

    /**
     * Last time this daemon wrote a resume cursor to disk, by happy session id.
     * Only a throttle input — the authoritative "what is on disk" value is
     * `session.persistedLastProcessedSeq`.
     */
    const resumeCursorPersistedAt = new Map<string, number>();

    /**
     * Keeps the on-disk resume cursor current while the session is running.
     *
     * Without this the cursor reaches disk only through
     * `preserveSessionForResume`, so a daemon that dies without its clean-stop
     * handlers (pod eviction, OOM, SIGKILL) strands every session it was
     * running: the persisted record keeps its start-time snapshot and resume
     * refuses with `SESSION_CURSOR_MISSING` forever.
     */
    const persistResumeCursorIfDue = (session: TrackedSession, metadataChanged = false): void => {
      const sessionId = session.happySessionId;
      const metadata = session.happySessionMetadataFromLocalWebhook;
      if (!sessionId || !session.encryption || !metadata) return;

      const cursor = session.runtime?.lastProcessedSeq;
      const now = Date.now();
      if (!decideResumeCursorPersist({
        cursor,
        persistedCursor: session.persistedLastProcessedSeq,
        lastPersistAt: resumeCursorPersistedAt.get(sessionId),
        now,
        metadataChanged,
      })) return;

      persistSession(sessionId, {
        encryptionKey: encodeBase64(session.encryption.encryptionKey),
        encryptionVariant: session.encryption.encryptionVariant,
        seq: session.encryption.seq,
        metadataVersion: session.encryption.metadataVersion,
        agentStateVersion: session.encryption.agentStateVersion,
        metadata,
        savedAt: now,
        userHomeDir: session.userHomeDir,
        lastProcessedSeq: cursor,
        agentEnvironment: session.agentEnvironment,
        deferredContinuationContextFile: session.deferredContinuationContextFile,
      });
      session.persistedLastProcessedSeq = cursor;
      resumeCursorPersistedAt.set(sessionId, now);
      logger.debug(`[DAEMON RUN] Persisted resume cursor ${cursor} for session ${sessionId}`);
    };

    const fetchServerSessionSnapshot = async (sessionId: string, encryption: SessionEncryptionData, token?: string): Promise<ServerSessionSnapshot | null> => {
      try {
        // `/v1/sessions` returns only the account's 150 most-recently-updated
        // sessions. On a shared daemon account that window can be under a day,
        // so a session idle longer than that would never be found — resume
        // refuses forever even though the server still has it (2026-08-27
        // incident). `/v2/sessions/lookup` looks up this one id directly with
        // no window.
        const response = await axios.post(`${configuration.serverUrl}/v2/sessions/lookup`, {
          ids: [sessionId],
        }, {
          headers: { Authorization: `Bearer ${token ?? credentials.token}` },
          timeout: 10_000,
        });
        const snapshot = parseServerSessionSnapshot(
          (response.data as { sessions?: unknown }).sessions,
          sessionId,
          encryption,
        );
        if (!snapshot) {
          logger.debug(`[DAEMON RUN] Server lookup for session ${sessionId} returned no matching record`);
        }
        return snapshot;
      } catch (error) {
        logger.debug(`[DAEMON RUN] Failed to fetch session snapshot from server: ${error instanceof Error ? error.message : error}`);
        return null;
      }
    };

    type ResumeSessionOptions = {
      model?: string;
      /** Saycode specs/claude-org-personal-coexistence I: resume only on the recorded organization binding. */
      aiAuthRequirement?: ResumeAuthRequirement;
      /**
       * Saycode specs/org-revoked-personal-continuation: asked for from outside, where a missing aiAuthRequirement means this PC's
       * own login may take over from a revoked account. Daemon-internal only: a resume of its own cannot tell, and is refused instead.
       */
      fromApp?: true;
      /** Saycode specs/unbound-session-org-resume: a fresh grant, taken only by a session that recorded no account. */
      aiAuthSelection?: AiAuthSelection;
      personalEndpoint?: PersonalEndpointSelection;
      permissionMode?: string;
      environmentVariables?: Record<string, string>;
      mcpCallerGrantEnvelope?: string;
      mcpConfigProjectId?: string;
      personalChatId?: string;
      /** Private channel host request. The public machine RPC cannot set this field. */
      channelHostChat?: true;
      /** Daemon-internal only: the grant a scheduled run exchanged for the conversation it delivers to. */
      trustedMcpContext?: AutomationMcpSpawnContext;
      expectedConnectors?: string[];
      /** Present = replace the roots granted at spawn (a live child is left untouched). */
      additionalDirectories?: string[];
      checkpointRestart?: true;
      /** Desktop extension MCP servers for the respawned process, checked at the RPC boundary. */
      launchMcpServers?: LaunchMcpRequest;
      /** `scode resume`: the resumed runner lends its native screen (terminalAttachSpawn.ts). */
      terminalAttach?: true;
      /** Daemon-internal only; never deserialized from a machine RPC. */
      writeScopeEnvironment?: Record<string, string>;
      writeScopeValidate?: () => Promise<void>;
      automation?: {
        directory: string;
        initialPrompt: string;
        environmentVariables: Record<string, string>;
        exitAfterFirstTurn: true;
      };
    };

    // Where the daemon's removed automation worktrees came from, so a Chat replied to after its run-once
    // session exited can resume in the same directory (2026-10-17).
    const githubWorktreeTombstones = createGithubWorktreeTombstoneStore({
      filePath: join(configuration.happyHomeDir, 'automation-worktree-tombstones.json'),
    });
    const reclaimGithubArtifacts = createGithubArtifactReclaimer({
      managedRoot: join(configuration.happyHomeDir, 'automation-worktrees'),
      isDirectoryInUse: directory => !launchReadiness.isReady() || pendingMachineStarts.size > 0
        || resumingSetupTokenSessions.size > 0 || isAutomationDirectoryInUse(directory),
    });
    const githubWorktreeArchiveRoot = join(configuration.happyHomeDir, 'automation-worktree-archive');
    const discardRememberedGithubWorktree = rememberGithubWorktreeRemoval(async ({ archive, ...input }: {
      repositoryRoot: string; worktreePath: string; archive?: true;
    }) => {
      if (archive) {
        const prune = () => pruneGithubWorktreeArchives(githubWorktreeArchiveRoot, Date.now());
        await (contextIsolationHostEnabled
          ? createFilesystemWriteAdmission({ home: configuration.happyHomeDir })(prune) : prune())
          .catch(error => logger.debug(`[DAEMON RUN] GitHub worktree archive pruning failed: ${error instanceof Error ? error.message : error}`));
      }
      return removeGithubTriggerWorktree({
        ...input,
        ...(archive ? { archiveTo: join(githubWorktreeArchiveRoot, basename(input.worktreePath)) } : {}),
        ...(admitSubprocess ? { admitSubprocess } : {}),
        reclaimArtifacts: async () => {
          const reclaim = () => reclaimGithubArtifacts(input);
          const report = await (contextIsolationHostEnabled
            ? createFilesystemWriteAdmission({ home: configuration.happyHomeDir })(reclaim) : reclaim());
          if (report.status !== 'deferred') logger.debug(`[DAEMON RUN] [github-artifact-reclaim] ${JSON.stringify(report)}`);
        },
      });
    }, {
      readHead: readWorktreeHead,
      record: (removed) => githubWorktreeTombstones.record(removed),
    });

    /** Sessions being resumed: an account switch at resume finds their record here, as it finds a live child's. */
    const resumingSetupTokenSessions = new Map<string, TrackedSession>();
    const spawnResumedSession = async (happySessionId: string, options?: ResumeSessionOptions): Promise<ResumeSessionResult> => {
      if (writeScopeRuntime?.isApplying(happySessionId) && !options?.writeScopeEnvironment) return { type: 'error', code: 'SESSION_RESUME_FAILED', errorMessage: 'Session folder permissions are being replaced' };

      if (!launchReadiness.isReady()) return { type: 'error', code: 'SESSION_RESUME_FAILED', errorMessage: 'Daemon is initializing; retry the resume shortly' };
      if (pendingMachineStarts.has(happySessionId)) return { type: 'error', code: 'SESSION_LIVE', errorMessage: 'The execution-bound session is still starting; retry shortly.' };
      // Before a live child is reused or a new one started: a session with no record of the required organization
      // would run on whatever login this PC has, which the caller asked to rule out.
      const resumeSource = findTrackedSessionById(happySessionId)?.agentEnvironment;
      const restoreManualToOrganization = !!options?.aiAuthRequirement && resumeSource?.[MANUAL_PERSONAL_ENV] !== undefined && !hasLiveDaemonChild(happySessionId, pidToTrackedSession.values(), isPidAlive, ownsUnresolvedJob);
      let freshSelection: ReturnType<typeof freshResumeSelection>;
      try {
        // A live child runs on its own record and is reused below: a grant sent for it is not needed (a resend racing a resume).
        freshSelection = freshResumeSelection(hasLiveDaemonChild(happySessionId, pidToTrackedSession.values(), isPidAlive, ownsUnresolvedJob) ? undefined : options?.aiAuthSelection, resumeSource);
      } catch (error) {
        return { type: 'error', code: 'SESSION_RESUME_FAILED', errorMessage: error instanceof Error ? error.message : String(error) };
      }
      const organizationRefusal = organizationResumeRefusal(options?.aiAuthRequirement, resumeSource, restoreManualToOrganization, freshSelection);
      if (organizationRefusal) return { type: 'error', code: 'CLAUDE_ORGANIZATION_RESUME_REQUIRED', errorMessage: `Session ${happySessionId} has no record of the required organization account.` };
      const resumeStartedAt = Date.now();
      let endResumeLaunch: (() => void) | undefined;
      let personalResumeLease: Record<string, string> | undefined;
      try {
        if (hasLiveDaemonChild(happySessionId, pidToTrackedSession.values(), isPidAlive, ownsUnresolvedJob)) {
          // The record vouches only for a process this resume starts: a live child may be on a consented personal fallback.
          if (options?.aiAuthRequirement) return { type: 'error', code: 'CLAUDE_ORGANIZATION_RESUME_REQUIRED', errorMessage: `Session ${happySessionId} is still running; its account cannot be vouched for by the record.` };
          if (options?.automation || options?.writeScopeEnvironment) {
            return {
              type: 'error',
              code: 'SESSION_LIVE',
              errorMessage: `Session ${happySessionId} is still running and cannot accept automation environment changes.`,
            };
          }
          logger.debug(`[DAEMON RUN] Resume requested for ${happySessionId} but a live child is already attached — reusing it`);
          return { type: 'success', sessionId: happySessionId };
        }

        const tracked = findTrackedSessionById(happySessionId);
        if (!tracked) {
          return {
            type: 'error',
            code: 'SESSION_NOT_TRACKED',
            errorMessage: `Session ${happySessionId} is not tracked by this daemon. It may have been started before the daemon or on another machine.`,
          };
        }
        if (!tracked.happySessionMetadataFromLocalWebhook) {
          return {
            type: 'error',
            code: 'SESSION_METADATA_MISSING',
            errorMessage: `Session ${happySessionId} has no metadata. Cannot resume.`,
          };
        }
        if (!tracked.encryption) {
          return {
            type: 'error',
            code: 'SESSION_ENCRYPTION_MISSING',
            errorMessage: `Session ${happySessionId} has no stored encryption data. It was likely started before this feature was available. Restart the daemon and start a new session to enable resume.`,
          };
        }
        // 2026-07-23 incident: pin preflight and child to ONE identity.
        // A child that syncs under a different account than the session owner
        // gets identical-looking 404s and exits — never spawn that child.
        if (workMachine && (tracked.userHomeDir || tracked.encryption.encryptionVariant !== 'dataKey' || options?.automation)) {
          return { type: 'error', code: 'SESSION_RESUME_FAILED', errorMessage: 'Work machine execution cannot resume this session binding' };
        }
        const diskCredentials = workMachine ? null : await readCredentials();
        const credentialDecision = workMachine
          ? { kind: 'daemon' as const, token: (await workMachine.device.renew(happySessionId)).token }
          : decideResumeCredentials({
          trackedUserHomeDir: tracked.userHomeDir,
          stagedToken: tracked.userHomeDir ? await readStagedTokenFromHomeDir(tracked.userHomeDir) : null,
          daemonToken: credentials.token,
          diskToken: diskCredentials?.token ?? null,
        });
        if (credentialDecision.kind === 'refuse') {
          return {
            type: 'error',
            code: 'SESSION_IDENTITY_MISMATCH',
            errorMessage: `Cannot resume session ${happySessionId}: ${credentialDecision.reason}`,
          };
        }
        if ((options?.automation || options?.channelHostChat) && !workMachine
            && !tokensShareIdentity(credentialDecision.token, credentials.token)) {
          return {
            type: 'error',
            code: 'SESSION_IDENTITY_MISMATCH',
            errorMessage: `Cannot safely resume session ${happySessionId}: it belongs to a different Happy account.`,
          };
        }
        if (!hasReliableResumeBaseline({
          reportedSeq: tracked.runtime?.lastProcessedSeq,
          persistedSeq: tracked.persistedLastProcessedSeq,
        })) {
          return {
            type: 'error',
            code: 'SESSION_CURSOR_MISSING',
            errorMessage: `Cannot safely resume session ${happySessionId}: no processed-message cursor is available.`,
          };
        }

        // Webhook metadata may be stale after the original child exits. Fetch a
        // fresh server snapshot before resuming. The snapshot is fetched with
        // the token the child will actually use, so an account mismatch fails
        // here (session not visible) instead of after spawn.
        const serverSnapshot = await fetchServerSessionSnapshot(happySessionId, tracked.encryption, credentialDecision.token);
        if (!serverSnapshot) {
          return {
            type: 'error',
            code: 'SESSION_SERVER_UNAVAILABLE',
            errorMessage: `Cannot safely resume session ${happySessionId}: latest server metadata is unavailable. Retry when the server is reachable.`,
          };
        }
        if (options?.channelHostChat && (!options.personalChatId
          || !isChannelChatMetadata(serverSnapshot.metadata, machineId, options.personalChatId))) {
          return { type: 'error', code: 'SESSION_RESUME_FAILED', errorMessage: 'The channel Chat is no longer on this machine.' };
        }
        // The skip baseline is the last seq the previous child delivered to its
        // agent loop — NOT the server head: messages that arrived while the
        // session had no process exist on the server but were never processed,
        // and a head baseline silently swallows them (2026-08-05 incident).
        const baselineSeq = resolveResumeBaselineSeq({
          reportedSeq: tracked.runtime?.lastProcessedSeq,
          persistedSeq: tracked.persistedLastProcessedSeq,
          webhookSeq: tracked.encryption.seq,
          serverSeq: serverSnapshot.seq,
        });
        const reconnectEnvironment = buildReconnectSessionEnvironment({
          sessionId: happySessionId,
          encryption: tracked.encryption,
          serverSnapshot,
          baselineSeq,
        });
        const previousSeq = tracked.encryption.seq;
        const metadata = applyServerSessionSnapshot(tracked, serverSnapshot);
        logger.debug(`[DAEMON RUN] Refreshed session ${happySessionId} snapshot for resume`, {
          previousSeq,
          nextSeq: tracked.encryption.seq,
          baselineSeq,
        });

        const resumeBinding = readSetupTokenResumeSelection(tracked.agentEnvironment);
        // aplus specs/org-llm-endpoints C5: an endpoint session resumes on its recorded target at its recorded
        // generation or not at all (a corrupt record throws here); no other address or source stands in.
        const resumeOrgEndpoint = readOrgEndpointResumeSelection(tracked.agentEnvironment);
        const resumePersonal = personalEndpointMarker(tracked.agentEnvironment?.[PERSONAL_ENDPOINT_BINDING_ENV]);
        const pickedPersonal = options?.personalEndpoint;
        if ((resumePersonal || metadata.personalLlmEndpoint) && (!resumePersonal || !pickedPersonal || pickedPersonal.endpointId !== resumePersonal.endpointId || pickedPersonal.generation !== resumePersonal.generation || pickedPersonal.ownerUserId !== resumePersonal.ownerUserId || pickedPersonal.issuer !== resumePersonal.issuer || resumePersonal.machineId !== machineId)) {
          return { type: 'error', code: 'SESSION_RESUME_FAILED', errorMessage: 'PERSONAL_ENDPOINT_FRESH_SELECTION_REQUIRED' };
        }
        if (pickedPersonal && !resumePersonal) return { type: 'error', code: 'SESSION_RESUME_FAILED', errorMessage: 'PERSONAL_ENDPOINT_SOURCE_CHANGE_FORBIDDEN' };
        if (resumeOrgEndpoint && resumeBinding) throw new Error('Recorded org endpoint and setup-token bindings conflict; the session is not resumed');
        // The session's own metadata says it ran on an endpoint, but this record has no binding (lost to a webhook the
        // daemon did not track, for one): whatever source would resume it now is another one.
        if (!resumeOrgEndpoint && !resumePersonal && isOrgEndpointBoundMetadata(metadata)) {
          return {
            type: 'error',
            code: 'SESSION_RESUME_FAILED',
            errorMessage: 'This session ran on an organization LLM endpoint and its binding is not recorded on this machine; the session is not resumed on another source.',
          };
        }
        // The local copy of the endpoint can be older than the administrator's last change (a removed address, a rotated
        // token, a stopped endpoint, a revoked assignment). Studio confirms the binding, or the session is not resumed.
        if (resumeOrgEndpoint) {
          // A start report Studio never took is sent first; resume-check is still the authority, so a failure here only logs.
          if (!orgSubagent?.hasAuthority(happySessionId)) await orgEndpointStartReports.resendIfPending(happySessionId, { bindingId: resumeOrgEndpoint.bindingId, targetId: resumeOrgEndpoint.candidates[0]! });
          const endpointVerdict = await (orgSubagent?.hasAuthority(happySessionId) ? orgSubagent : orgEndpointStudio).checkResume({
            bindingId: resumeOrgEndpoint.bindingId, sessionId: happySessionId, endpointId: resumeOrgEndpoint.endpointId,
            targetId: resumeOrgEndpoint.candidates[0]!, generation: resumeOrgEndpoint.generation,
          });
          if (!endpointVerdict.ok) {
            return {
              type: 'error',
              code: 'SESSION_RESUME_FAILED',
              errorMessage: `The organization LLM endpoint of this session could not be confirmed (${endpointVerdict.reason}); the session is not resumed on another source.`,
            };
          }
        }
        const resumeMachineRuntime = resumeBinding && isMachineSetupTokenBinding(resumeBinding.binding)
          ? await machineRuntimeFor(resumeBinding.binding.companyId) : undefined;
        const recoveredMachineEnvironment = resumeMachineRuntime && resumeBinding
          ? await resumeMachineRuntime.resume(tracked, resumeBinding.binding as Parameters<MachineSetupTokenRuntime['resume']>[1])
          : undefined;
        const currentMachineBinding = recoveredMachineEnvironment ? readSetupTokenResumeSelection(recoveredMachineEnvironment)?.binding : undefined;
        const unstartedMachineExecution = currentMachineBinding && isMachineSetupTokenBinding(currentMachineBinding) && !metadata.claudeSessionId
          && await resumeMachineRuntime!.canStartWithoutConversation(currentMachineBinding);
        const launch = buildResumeLaunch(
          { id: happySessionId, active: true, metadata },
          {
            startedBy: 'daemon',
            claudeStartingMode: 'remote',
            automationPrompt: options?.automation !== undefined,
            emptyCodexSession: { serverSeq: serverSnapshot.seq, processedSeq: baselineSeq },
            // A machine setup-token execution proves an unused session only through its launch journal.
            ...(resumeBinding && isMachineSetupTokenBinding(resumeBinding.binding) ? {} : { emptyClaudeSession: { serverSeq: serverSnapshot.seq, processedSeq: baselineSeq } }),
            ...(unstartedMachineExecution ? { emptyMachineClaudeSession: { sessionId: happySessionId, serverSeq: serverSnapshot.seq, processedSeq: baselineSeq, startNeverSubmitted: true as const } } : {}),
          },
        );

        // aplus-dev-studio strict-followup-plan F2 — checked before the restore below: a worktree
        // being removed is neither resumed in nor put back. Registered first, so a removal's dry run
        // running now sees this resume (or this resume sees its reservation).
        endResumeLaunch = await worktreeRemovalReservations.beginLaunch(launch.cwd);
        const resumeRemovalRefusal = await spawnRefusalForRemoval(launch.cwd);
        if (resumeRemovalRefusal) return { type: 'error', code: 'SESSION_RESUME_FAILED', errorMessage: resumeRemovalRefusal };

        // The managed worktree this session ran in may have been cleaned up
        // while it was idle; put it back at the same path so the agent's
        // transcript (keyed by that path) resumes intact.
        const claudeSessionId = metadata.claudeSessionId;
        const restoredWorktree = await restoreMissingManagedWorktree({
          cwd: launch.cwd,
          ...(admitSubprocess ? { admitSubprocess } : {}),
          readBranchHint: async () => claudeSessionId
            ? readClaudeTranscriptBranch(join(getProjectPath(launch.cwd), `${claudeSessionId}.jsonl`))
            : null,
          findRemovedAutomationWorktree: async (cwd) => githubWorktreeTombstones.find(cwd),
        });
        if (restoredWorktree.kind === 'recreated' || restoredWorktree.kind === 'failed') {
          logger.debug(`[DAEMON RUN] Missing worktree for resumed session ${happySessionId}`, restoredWorktree);
        }
        if (restoredWorktree.kind === 'failed') {
          throw new Error(`session directory ${launch.cwd} was removed and could not be recreated (${restoredWorktree.reason})`);
        }
        if (restoredWorktree.kind === 'recreated' && restoredWorktree.source === 'recorded-head') {
          // Owned again by the daemon: removed once no session works in it, even if this resume is refused below.
          githubWorktreeTombstones.markRestored({ worktreePath: restoredWorktree.worktreePath, directory: launch.cwd });
          // A worktree kept dirty past its retention was archived before removal; without this the
          // agent resumes in a clean tree while its transcript says the edits were made.
          const worktreePath = restoredWorktree.worktreePath;
          const archive = join(githubWorktreeArchiveRoot, basename(worktreePath));
          await (admitSubprocess?.([worktreePath]) ?? Promise.resolve())
            .then(() => restoreArchivedGithubWorktreeChanges({ archiveFrom: archive, worktreePath }))
            .then(
              restored => restored && logger.debug(`[DAEMON RUN] Put archived changes back into ${worktreePath}`),
              error => logger.debug(`[DAEMON RUN] Archived changes for ${worktreePath} could not be put back; they remain in ${archive}: ${error instanceof Error ? error.message : error}`),
            );
        }

        // After the restore: this resolves the session directory, which a
        // removed worktree no longer has (2026-10-17, ENOENT before restore ran).
        if (!options?.checkpointRestart) {
          const checkpointAuthority = await resolveCheckpointSessionAuthority({
            sessionId: happySessionId,
            trackedSession: tracked,
            checkpointRoot: join(configuration.happyHomeDir, 'checkpoints'),
            platform: process.platform,
          });
          if (
            checkpointAuthority?.protection.status === 'unavailable'
            && checkpointAuthority.protection.reason === 'excluded-path'
          ) {
            return {
              type: 'error',
              code: 'SESSION_RESUME_FAILED',
              errorMessage: `Session ${happySessionId} requires the dedicated checkpoint restart action.`,
            };
          }
        }

        const scopeSelection = options?.writeScopeEnvironment ? scopeResumeSelection(metadata) : undefined;
        if (scopeSelection) launch.args.push(...scopeSelection.args);

        // An ACP agent takes its model with each message; `opencode acp` has no --model flag.
        if (options?.model && resumeLaunchAgent(launch) !== 'opencode') {
          launch.args.push('--model', options.model);
        }
        if (options?.permissionMode) {
          launch.args.push('--permission-mode', options.permissionMode);
        } else if (options?.automation) {
          // The isolated automation prompt elevates only its own queue item.
          // Keep the process default gated until run-once exits after it.
          launch.args.push('--permission-mode', 'default');
        }

        if (options?.automation
            && await resolveAutomationDirectoryMatch(
              launch.cwd,
              options.automation.directory,
            ) !== true) {
          return {
            type: 'error',
            code: 'SESSION_DIRECTORY_MISMATCH',
            errorMessage: `Session ${happySessionId} belongs to a different directory.`,
          };
        }

        await fs.access(launch.cwd);

        // resume 도 같은 단일 env 한도에 걸린다 — review_apply 는 원 세션을
        // 재개하면서 diff 가 인라인된 같은 프롬프트를 싣는다.
        const stagedResumePrompt = options?.automation
          ? await stageInitialPromptEnvironment(options.automation.initialPrompt)
          : null;

        const resumeAgent = resumeLaunchAgent(launch);
        const inheritedResumeEnvironment = resolveInheritedSpawnEnvironment({
          agent: resumeAgent,
          env: process.env,
          filterCredentials: options?.automation !== undefined,
        });
        const priorCheckpointContext = readCheckpointSpawnContext(tracked.agentEnvironment ?? {});
        // A setup-token-bound session resumes on its recorded generation; when that account left this PC it moves,
        // still the same session, onto an account Studio assigns (Saycode specs/managed-account-session-continuation).
        const resumeGrantSource = resolveResumeMcpGrantSource({
          trustedMcpContext: options?.trustedMcpContext,
          mcpCallerGrantEnvelope: options?.mcpCallerGrantEnvelope,
          mcpConfigProjectId: options?.mcpConfigProjectId,
        });
        if (!resumeGrantSource.ok) {
          return {
            type: 'error',
            code: 'MCP_CALLER_GRANT_REJECTED',
            errorMessage: 'MCP caller grant has conflicting trusted and envelope sources',
          };
        }
        const resumeMcpConfigProjectId = resumeGrantSource.mcpConfigProjectId;
        const personalResumeWorkspace = { ...(resumeMcpConfigProjectId ? { projectId: resumeMcpConfigProjectId } : {}), ...(options?.personalChatId ? { personalChatId: options.personalChatId } : {}) };
        if (resumePersonal) assertPersonalEndpointWorkspace(resumePersonal.workspace, personalResumeWorkspace);
        resumingSetupTokenSessions.set(happySessionId, tracked);
        const credentialStartedAt = Date.now();
        let resumedCredentials: ResumedCredentials;
        try {
          resumedCredentials = resumePersonal && pickedPersonal ? { environment: await personalEndpointEnvironment('claude', pickedPersonal, machineId, 'resume', personalResumeWorkspace), rebound: false } : tracked.agentEnvironment?.[AGENT_PLAN_DESCRIPTOR_ENV] ? { environment: {}, rebound: false } : recoveredMachineEnvironment ? { environment: recoveredMachineEnvironment, rebound: false } : resumeOrgEndpoint

            ? { environment: await resolveManagedAiCredentialEnvironment(resumeAgent, resumeOrgEndpoint), rebound: false }
            : await resumeSetupTokenEnvironment({
            sessionId: happySessionId,
            recorded: tracked.agentEnvironment?.[SETUP_TOKEN_BINDING_ENV],
            manualChoice: restoreManualToOrganization ? undefined : tracked.agentEnvironment?.[MANUAL_PERSONAL_ENV],
            resolve: () => resolveManagedAiCredentialEnvironment(resumeAgent, resumeBinding?.selection ?? freshSelection, resumeBinding?.binding),
            rebind: (sessionId, running) => setupTokenAccountSwitch?.rebind(sessionId, running) ?? Promise.resolve({ ok: false, reason: 'STUDIO_UNAVAILABLE' }),
            release: options?.fromApp ? (sessionId, running) => setupTokenAccountSwitch?.release(sessionId, running, !!options.aiAuthRequirement) ?? Promise.resolve({ ok: false, reason: 'STUDIO_UNAVAILABLE' }) : undefined,
          });
        } finally {
          resumingSetupTokenSessions.delete(happySessionId);
          logger.debug(`[timing] resume managed-credential-environment ${Date.now() - credentialStartedAt}ms`);
        }
        const managedAiCredentialEnvironment = resumedCredentials.environment;
        if (resumePersonal) personalResumeLease = managedAiCredentialEnvironment;
        if (restoreManualToOrganization && (!managedAiCredentialEnvironment[SETUP_TOKEN_BINDING_ENV] || persistAttachmentCredentialBinding(tracked, managedAiCredentialEnvironment[SETUP_TOKEN_BINDING_ENV], null).status !== 'committed')) throw new Error('CLAUDE_PERSONAL_SELECTION_PERSISTENCE_REQUIRED');
        const mcpEnvironment = prepareMcpChildEnvironment({
          environmentVariables: overlayManagedCredentialEnvironment(buildResumedSessionSpawnEnvironment({
            inherited: inheritedResumeEnvironment,
            runtime: options?.environmentVariables,
            automation: options?.automation?.environmentVariables,
            explicit: {
              ...reconnectEnvironment,
              ...(tracked.deferredContinuationContextFile
                && existsSync(tracked.deferredContinuationContextFile)
                ? {
                  HAPPY_DEFERRED_CONTINUATION_CONTEXT_FILE:
                    tracked.deferredContinuationContextFile,
                }
                : {}),
              // user-credential 세션은 원래 계정의 스테이징 자격증명으로 복원 —
              // 없으면 위의 credentialDecision 이 이미 refuse 했다.
              ...(credentialDecision.kind === 'user-staged'
                ? { HAPPY_HOME_DIR: credentialDecision.homeDir }
                : {}),
              ...(options?.automation ? {
                ...stagedResumePrompt!.env,
                HAPPY_AUTOMATION_RESUME_PROMPT: '1',
                HAPPY_AUTOMATION_RUN_ONCE: '1',
              } : {}),
              ...(options?.terminalAttach ? { [TERMINAL_ATTACH_ENV]: '1' } : {}),
              // Always written: a resume request cannot announce a move the daemon did not make.
              [SETUP_TOKEN_RESUME_REBOUND_ENV]: resumedCredentials.unassigned ? 'unassigned' : resumedCredentials.rebound ? '1' : '',
              ...orgScopeHintEnvironment(resumeMcpConfigProjectId),
            },
            agentEnvironment: tracked.agentEnvironment,
            sessionId: happySessionId,
            // Automation runs are left as they were captured; sessions people started get the grant they missed.
            ...(options?.automation ? {} : { defaultAgentRoot: launch.cwd }),
          }), managedAiCredentialEnvironment),
          mcpCallerGrantEnvelope: options?.mcpCallerGrantEnvelope,
          trustedMcpCallerGrant: resumeGrantSource.trustedMcpCallerGrant,
          mcpConfigProjectId: resumeMcpConfigProjectId,
          expectedConnectors: options?.expectedConnectors,
          lifecycle: 'resume',
          trustedConfigUrl: process.env.HAPPY_APLUS_MCP_CONFIG_URL,
          trustedStudioOrigin: readTrustedStudioOrigin(process.env),
        }, mcpCallerGrantConsumer);
        if (!mcpEnvironment.ok) {
          return {
            type: 'error',
            code: 'MCP_CALLER_GRANT_REJECTED',
            errorMessage: `MCP caller grant rejected (${mcpEnvironment.reason})`,
          };
        }
        // Rebuilt for every resumed process: a resume that carries no project keys (a checkpoint restart) reports none.
        const requestedResumeEnvironment = { ...options?.environmentVariables, ...options?.automation?.environmentVariables };
        mcpEnvironment.environmentVariables[ENV_KEY_REPORT_ENV] = encodeEnvKeyReport(buildEnvKeyReport({
          origin: 'resume',
          requested: requestedResumeEnvironment,
          forwarded: requestEnvironmentReachingSession(requestedResumeEnvironment, managedAiCredentialEnvironment),
          isUnsafe: isUnsafeRequestKey,
        }));
        const checkpointProjectId = resumeMcpConfigProjectId?.trim()
          || priorCheckpointContext?.projectId;
        if (
          priorCheckpointContext
          && checkpointProjectId
          && priorCheckpointContext.projectId !== checkpointProjectId
        ) {
          return {
            type: 'error',
            code: 'SESSION_RESUME_FAILED',
            errorMessage: 'Checkpoint project binding cannot change while resuming a session',
          };
        }
        const authoritativeCheckpointProjectId = priorCheckpointContext?.projectId
          ?? (resumeGrantSource.hasAuthoritativeProject ? checkpointProjectId : undefined);
        /*
         * Lesson wiring, re-established for the resumed child.
         *
         * `prepareMcpChildEnvironment` above strips every `HAPPY_LESSON_` and
         * `CLAUDE_MEMORY_` key, because a caller must not be able to forge
         * them — and that strip takes the daemon's own two with it. Without
         * this the first resume of any session lost its state root and its
         * owner marker, so the host went quiet and an inherited marker decided
         * who injects. Same helper as the fresh spawn, so the two agree.
         */
        const resumeLessonLaunch = await applyLessonLaunchEnvironment({
          environment: mcpEnvironment.environmentVariables,
          // What the resumed child will actually authenticate with, which the
          // credential decision above already resolved and verified.
          callerToken: credentialDecision.token,
          daemonToken: credentials.token,
          daemonHomeDir: configuration.happyHomeDir,
          projectId: authoritativeCheckpointProjectId ?? null,
          hasSessionAuthority: Boolean(authoritativeCheckpointProjectId
            && mcpEnvironment.environmentVariables.HAPPY_APLUS_MCP_CALLER_GRANT),
          eligible: !standaloneWindows && Boolean(process.env.HAPPY_APLUS_MCP_CONFIG_URL && machineId),
          hostIsReady: async () => Boolean(
            authoritativeCheckpointProjectId
            && await lessonHosts.ensureOpen(authoritativeCheckpointProjectId),
          ),
        });
        logger.debug(`[lesson-host] resume owner=${resumeLessonLaunch.decision.owner} (${resumeLessonLaunch.decision.reason})`);
        const resumedEnvironment = applyAppliedAiAuthSourceEnv(injectCheckpointSpawnContext(
          resumeLessonLaunch.environment,
          authoritativeCheckpointProjectId
            ? {
              projectId: authoritativeCheckpointProjectId,
              worktreeId: priorCheckpointContext?.worktreeId ?? null,
              checkpointRoot: join(configuration.happyHomeDir, 'checkpoints'),
            }
            : undefined,
        ), Object.keys(managedAiCredentialEnvironment).length > 0);
        // Approvals and revocations made while the session was stopped, like additional directories below.
        // A resume never fails on this: the person is continuing the chat (reapplyAdditionalDirectoriesOnResume).
        try {
          replaceApprovedWriteRootsInEnvironment(resumedEnvironment, resolveDaemonApprovedRoots(process.env, configuration.happyHomeDir)?.() ?? [], resolveSandboxTrustFloor(), os.userInfo().homedir);
        } catch {
          logger.debug(`[DAEMON RUN] Kept the approved write roots for ${happySessionId}: the sandbox config was unreadable`);
        }
        if (options?.additionalDirectories !== undefined) {
          // Roots registered while the session was stopped only reach the sandbox here:
          // the OS sandbox profile is fixed for the life of the child process.
          const reapplied = await reapplyAdditionalDirectoriesOnResume(resumedEnvironment, {
            requested: options.additionalDirectories,
            primaryDirectory: launch.cwd,
            allowedRoot: resolveDaemonAllowedRoot(process.env, os.homedir()),
            approvedRoots: resolveDaemonApprovedRoots(process.env, configuration.happyHomeDir)?.(),
          });
          if (!reapplied.applied) {
            logger.debug(`[DAEMON RUN] Kept the granted additional directories for ${happySessionId}: the requested list was rejected`);
          }
        }

        // The same launch MCP rule as a spawn, for the process this resume starts; a live child above keeps its own.
        const resumeLaunchMcp = prepareLaunchMcpServers({
          request: options?.launchMcpServers,
          agent: resumeAgent,
          lookupServerNames: async () => [
            ...await fetchAplusMcpServerNames(resumedEnvironment, credentialDecision.token, machineId) ?? [],
            ...agentMcpServerNames(resumeAgent, { env: resumedEnvironment, homeDir: os.homedir(), cwd: launch.cwd }),
          ],
        });
        Object.assign(resumedEnvironment, resumeLaunchMcp.environment);

        const result = await spawnResumedWithBrowserTaskRegistration({
          broker: browserTaskBroker,
          agentSessionId: happySessionId,
          env: resumedEnvironment,
          spawn: async (env) => {
            if (options?.writeScopeEnvironment) {
              if (!options.writeScopeValidate) throw new Error('WRITE_SCOPE_VALIDATION_REQUIRED');
              await options.writeScopeValidate();
              env = { ...env, ...options.writeScopeEnvironment, ...scopeSelection?.environment };
            }
            return spawnTrackedHappyProcess({
              args: launch.args,
              cwd: launch.cwd,
              // This launch alone receives the validated reconnect lineage.
              env,
              userHomeDir: credentialDecision.kind === 'user-staged' ? credentialDecision.homeDir : undefined,
              resumeTargetSessionId: happySessionId,
              managedAiCredentialEnvironment,
            });
          },
          ownerPid: () => Array.from(pidToTrackedSession.values()).find((session) => session.happySessionId === happySessionId)?.pid,
          onRevokeFailure: reportBrowserTaskRevokeFailure,
        });
        if (result.type === 'error') return { ...result, code: 'SESSION_RESUME_FAILED' };
        if (result.type !== 'success') return result;
        personalResumeLease = undefined; // The tracked child now owns release.
        const launchMcpDropped = await resumeLaunchMcp.report();
        return launchMcpDropped ? { ...result, launchMcpDropped } : result;
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : (error && typeof error === 'object' ? JSON.stringify(error) : String(error));
        logger.debug(`[DAEMON RUN] Failed to resume session: ${errorMessage}`, error instanceof Error ? error.stack : undefined);
        return {
          type: 'error',
          code: 'SESSION_RESUME_FAILED',
          errorMessage: `Failed to resume session: ${errorMessage}`,
        };
      } finally {
        endResumeLaunch?.();
        if (personalResumeLease) await releasePersonalEndpointEnvironment(personalResumeLease).catch(() => logger.warn('[personal-llm] resume cleanup unavailable'));
        logger.debug(`[timing] resume total ${Date.now() - resumeStartedAt}ms`);
      }
    };

    // Concurrent resume RPCs for the same session share one spawn (2026-08-05:
    // two RPCs 6.7s apart double-spawned a session; both children were later
    // empty-reaped together).
    const resumeInFlight = new Map<string, Promise<ResumeSessionResult>>();
    // Client-sent env per session, memory only; daemon-started resumes re-send it (Chat org env).
    const requestEnvironments = createRequestEnvironmentMemory();
    // aplus-dev-studio strict-followup-plan F2 — a worktree between its removal's dry run and the
    // removal takes no new conversation. The launch is registered before the check and stays until the
    // session is tracked, so a dry run running now sees it (or it sees the dry run's reservation).
    const spawnSession = async (
      options: SpawnSessionOptions,
      trustedMcpContext?: AutomationMcpSpawnContext,
    ): Promise<SpawnSessionResult> => {
      const spawnStartedAt = Date.now();
      const endLaunch = await worktreeRemovalReservations.beginLaunch(options.directory);
      let workspaceReservation: Awaited<ReturnType<NonNullable<typeof contextWorkspace>['beginManualLaunch']>> | null = null;
      const workspaceLaunch: WorkspaceLaunchObservation = { submitted: false, tracked: false };
      let stopSubmissionObservation: (() => void) | undefined;
      try {
        const removalRefusal = await spawnRefusalForRemoval(options.directory);
        if (removalRefusal) return { type: 'error', errorMessage: removalRefusal };
        if (contextWorkspace && !contextOwnedChildren.has(options)) {
          workspaceReservation = await contextWorkspace.beginManualLaunch(await manualPreparationRoots([options.directory, ...options.additionalDirectories ?? []]));
          if (!workspaceReservation.acquired) return manualLaunchRefusal(workspaceReservation);
          const reservation = workspaceReservation;
          workspaceLaunch.onObservedExit = async () => {
            if (!await reservation.finish({ submitted: true, tracked: true }, observedWorkspaceExit)) throw new Error('WORKSPACE_CUSTODY_UNCONFIRMED');
          };
          workspaceLaunch.onUnconfirmedExit = () => reservation.retainUnconfirmed();
          stopSubmissionObservation = ownedStartGuard.observeSubmission(options);
        }
        return await spawnSessionUnchecked(options, trustedMcpContext, workspaceLaunch);
      } finally {
        try {
          if (workspaceReservation?.acquired) {
            await workspaceReservation.finish(workspaceLaunch);
            if (workspaceLaunch.submitted && !workspaceLaunch.exitObserved) {
              try { await workspaceReservation.retainUnconfirmed(); }
              catch (error) { logger.warn('[workspace-context] Unobserved preparation custody handoff unconfirmed', error); }
            }
          }
        }
        finally {
          stopSubmissionObservation?.();
          endLaunch();
          logger.debug(`[timing] spawn total ${Date.now() - spawnStartedAt}ms`);
        }
      }
    };

    const lentScreen = (sessionId: string) => ({
      lending: () => hasLiveDaemonChild(sessionId, [...pidToTrackedSession.values()].filter((session) => session.terminalAttach), isPidAlive, ownsUnresolvedJob),
      published: () => existsSync(terminalAttachRecordPath(configuration.happyHomeDir, sessionId)),
    });
    const resumeSession = async (happySessionId: string, options?: ResumeSessionOptions): Promise<ResumeSessionResult> => {
      if (options?.terminalAttach) {
        const screen = await settleLentScreen({ underway: () => resumeInFlight.get(happySessionId), ...lentScreen(happySessionId) });
        if (screen === 'lent') return { type: 'success', sessionId: happySessionId };
        if (screen === 'unsettled' || hasLiveDaemonChild(happySessionId, pidToTrackedSession.values(), isPidAlive, ownsUnresolvedJob)) {
          return { type: 'error', code: 'SESSION_LIVE', errorMessage: `Session ${happySessionId} is running without a terminal screen to attach to.` };
        }
        // A runner that crashed leaves its record, and `scode` would attach to a socket nobody serves.
        rmSync(terminalAttachRecordPath(configuration.happyHomeDir, happySessionId), { force: true });
      }
      return shareResumeInFlight(resumeInFlight, happySessionId, options?.aiAuthRequirement, () => spawnResumedSession(happySessionId, options));
    };

    const queueCheckpointRestart = createCheckpointRestartQueue();
    const restartCheckpointSession = (authority: CheckpointRpcSessionAuthority, preserveProtection = false): Promise<void> =>
      queueCheckpointRestart(authority.sessionId, preserveProtection, async () => {
        await restartCheckpointProtectedSession(authority, {
          resolveTarget: async (sessionId) => {
            const tracked = findTrackedSessionById(sessionId);
            const sandboxConfig = tracked?.happySessionMetadataFromLocalWebhook?.sandbox;
            const context = readCheckpointSpawnContext(tracked?.agentEnvironment ?? {});
            if (!tracked?.directory || !tracked.encryption || !sandboxConfig || !context) return null;
            const projectPath = await fs.realpath(tracked.directory);
            return {
              sessionId,
              projectId: context.projectId,
              worktreeId: context.worktreeId,
              projectPath,
              pid: tracked.pid,
              active: pidToTrackedSession.get(tracked.pid) === tracked,
              knownStopped: tracked.startedBy !== 'persisted',
              sandboxConfig,
              terminate: async () => {
                if (pidToTrackedSession.get(tracked.pid) !== tracked) {
                  throw new Error('checkpoint protected restart target changed before termination');
                }
                if (!preserveSessionForResume(tracked, preserveProtection ? 'checkpoint-protection-refresh' : 'checkpoint-protection-disabled')) {
                  throw new Error('checkpoint protected restart cannot preserve the session');
                }
                await stopServerProcess({ pid: tracked.pid });
                if (pidToTrackedSession.get(tracked.pid) === tracked) {
                  pidToTrackedSession.delete(tracked.pid);
                  recoveredPendingSpawnStartedAt.delete(tracked.pid);
                  sessionStartTimes.delete(tracked.pid);
                  pidToAdoptedAt.delete(tracked.pid);
                  resumeCursorPersistedAt.delete(sessionId);
                  persistTrackedSessions();
                }
              },
            };
          },
          isProcessAlive: isPidAlive,
          resume: (sessionId, environmentVariables) => spawnResumedSession(sessionId, {
            environmentVariables,
            checkpointRestart: true,
          }),
        }, { preserveProtection });
      });

    const verifyRecoveryNativeSession = async (session: ReconnectableHappySession): Promise<boolean> => {
      // Recovery inspection starts another provider app-server outside the owned session Job.
      if (standaloneWindows) return false;
      const metadata = session.metadata;
      if ((metadata.flavor === 'codex' || metadata.codexThreadId) && metadata.codexThreadId) {
        const client = new CodexAppServerClient();
        try {
          await client.connect();
          await client.readThread({ threadId: metadata.codexThreadId, includeTurns: false });
          return true;
        } catch (error) {
          logger.debug(`[DAEMON RUN] Codex recovery preflight failed for ${session.id}: ${error instanceof Error ? error.message : String(error)}`);
          return false;
        } finally {
          await client.disconnect().catch(() => {});
        }
      }

      if ((metadata.flavor === 'claude' || metadata.claudeSessionId) && metadata.claudeSessionId) {
        return claudeCheckSession(metadata.claudeSessionId, metadata.path);
      }
      return false;
    };

    const spawnRecoveredSession = async (
      previousSessionId: string,
      options: RecoverSessionOptions,
    ): Promise<RecoverSessionResult> => {
      let serverSession: ReconnectableHappySession;
      try {
        serverSession = await resolveReconnectableSession(previousSessionId);
      } catch (error) {
        return { type: 'error', ...classifyRecoveryLookupError(error) };
      }

      const pathExists = await fs.access(serverSession.metadata.path).then(() => true).catch(() => false);
      const nativeSessionExists = pathExists
        ? await verifyRecoveryNativeSession(serverSession)
        : false;
      const persistedSession = readPersistedSessions()[serverSession.id];
      const decision = decideUntrackedSessionRecovery({
        serverSession,
        persistedSession,
        pathExists,
        nativeSessionExists,
      });

      if (decision.kind === 'refuse') {
        return {
          type: 'error',
          code: decision.code,
          errorMessage: decision.reason,
        };
      }

      if (decision.kind === 'same-session') {
        const recoveredPersisted = hydrateRecoveredSessionFromPersisted(
          persistedSession,
          decision.baselineSeq,
        );
        const recovered: TrackedSession = {
          ...recoveredPersisted,
          startedBy: 'recovered from persisted session',
          happySessionId: serverSession.id,
          happySessionMetadataFromLocalWebhook: serverSession.metadata,
          encryption: {
            encryptionKey: serverSession.encryptionKey,
            encryptionVariant: serverSession.encryptionVariant,
            seq: serverSession.seq,
            metadataVersion: serverSession.metadataVersion,
            agentStateVersion: serverSession.agentStateVersion,
          },
          pid: 0,
        };
        sessionIdToFinishedSession.set(serverSession.id, recovered);
        persistSession(serverSession.id, {
          encryptionKey: encodeBase64(serverSession.encryptionKey),
          encryptionVariant: serverSession.encryptionVariant,
          seq: serverSession.seq,
          metadataVersion: serverSession.metadataVersion,
          agentStateVersion: serverSession.agentStateVersion,
          metadata: serverSession.metadata,
          savedAt: Date.now(),
          userHomeDir: recoveredPersisted.userHomeDir,
          lastProcessedSeq: decision.baselineSeq,
          agentEnvironment: recoveredPersisted.agentEnvironment,
          deferredContinuationContextFile: recoveredPersisted.deferredContinuationContextFile,
        });

        const result = await spawnResumedSession(serverSession.id, {
          fromApp: true,
          model: options.model,
          permissionMode: options.permissionMode,
          // The new-session branch below passes it too; dropping it here started the child without it.
          environmentVariables: options.environmentVariables,
          mcpCallerGrantEnvelope: options.mcpCallerGrantEnvelope,
          mcpConfigProjectId: options.mcpConfigProjectId,
          expectedConnectors: options.expectedConnectors,
        });
        if (result.type !== 'success') {
          return result.type === 'error'
            ? result
            : {
              type: 'error',
              code: 'SESSION_RESUME_FAILED',
              errorMessage: `Unexpected recovery result: ${result.type}`,
            };
        }
        return {
          type: 'success',
          sessionId: result.sessionId,
          previousSessionId: serverSession.id,
          recovery: 'same-session',
          initialPromptDelivered: false,
        };
      }

      const spawned = await spawnSession({
        directory: decision.directory,
        agent: decision.agent,
        environmentVariables: {
          ...options.environmentVariables,
          ...resolveRecoveredInputEvidenceEnvironment({
            savedEnvironment: persistedSession?.agentEnvironment,
            metadata: serverSession.metadata,
            requestedEnvironment: options.environmentVariables,
          }),
        },
        permissionMode: options.permissionMode,
        mcpCallerGrantEnvelope: options.mcpCallerGrantEnvelope,
        mcpConfigProjectId: options.mcpConfigProjectId,
        expectedConnectors: options.expectedConnectors,
        ...(decision.agent === 'claude'
          ? { resumeClaudeSessionId: decision.resumeClaudeSessionId }
          : { resumeCodexThreadId: decision.resumeCodexThreadId }),
        parentSessionId: serverSession.id,
        createdByAccountId: serverSession.metadata.createdBy?.accountId,
        createdByDisplayName: serverSession.metadata.createdBy?.displayName,
        initialPrompt: options.initialPrompt,
        initialPromptLocalId: options.initialPromptLocalId,
        appendSystemPrompt: options.appendSystemPrompt,
        saycodeSystemPromptEnabled: options.saycodeSystemPromptEnabled,
        saycodePromptBlocks: options.saycodePromptBlocks,
      });
      if (spawned.type !== 'success') {
        return {
          type: 'error',
          code: 'SESSION_RESUME_FAILED',
          errorMessage: spawned.type === 'error'
            ? spawned.errorMessage
            : `Unexpected recovery result: ${spawned.type}`,
        };
      }
      return {
        type: 'success',
        sessionId: spawned.sessionId,
        previousSessionId: serverSession.id,
        recovery: 'new-session',
        initialPromptDelivered: true,
      };
    };
    const recoveryInFlight = new Map<string, Promise<RecoverSessionResult>>();
    /*
     * aplus codexcli-daemon-restart-drain R1·R2: a restart drain closes the doors new work comes in
     * by — machine RPC spawn/resume/recover, the loopback `/spawn-session`, channel host launches —
     * with a retryable `daemon-restarting` refusal before anything runs. The daemon's own automation
     * paths are not gated here: their runners are paused, and a tick already in flight is part of
     * what the drain waits for, so it must be able to finish.
     */
    const restartRefusal = (kind: 'launch' | 'resume') => {
      const deadlineAt = launchReadiness.restartDeadline();
      return deadlineAt === null ? null : daemonRestartingRefusal(kind, deadlineAt);
    };
    // Admitted but not yet tracked launches count as in a turn for the drain (cross review H4).
    const admittedLaunches = createAdmittedLaunchCounter();
    const spawnSessionAdmitted = async (options: SpawnSessionOptions, trustedMcpContext?: AutomationMcpSpawnContext): Promise<SpawnSessionResult> =>
      restartRefusal('launch') ?? admittedLaunches.track(() => spawnSession(options, trustedMcpContext));
    const resumeSessionAdmitted = async (happySessionId: string, options?: ResumeSessionOptions): Promise<ResumeSessionResult> =>
      restartRefusal('resume') ?? admittedLaunches.track(() => resumeSession(happySessionId, { ...options, fromApp: true }));
    const resumeRememberingEnvironment = requestEnvironments.rememberResume(
      resumeSessionAdmitted,
      // `scode resume` waits for the runner of the screen that just closed and then starts a new one.
      (sessionId, options) => !resumeInFlight.has(sessionId)
        && (!hasLiveDaemonChild(sessionId, pidToTrackedSession.values(), isPidAlive, ownsUnresolvedJob)
          || (options?.terminalAttach === true && !lentScreen(sessionId).published())),
    );

    const recoverSession = (
      happySessionId: string,
      options: RecoverSessionOptions,
    ): Promise<RecoverSessionResult> => shareInFlight(
      recoveryInFlight,
      happySessionId,
      () => spawnRecoveredSession(happySessionId, options),
    );

    const resumeAutomationSession: ServerAutomationExecutorInput['resumeSession'] = async (input) => {
      const trackedTarget = findTrackedSessionById(input.sessionId);
      const trackedDirectory = trackedTarget?.happySessionMetadataFromLocalWebhook?.path;
      const sameDirectory = trackedDirectory
        ? await resolveAutomationDirectoryMatch(trackedDirectory, input.directory)
        : null;
      const preflight = decideAutomationResumePreflight({
        resumeInFlight: resumeInFlight.has(input.sessionId),
        live: hasLiveDaemonChild(input.sessionId, pidToTrackedSession.values(), isPidAlive, ownsUnresolvedJob),
        sameDirectory,
      });
      if (preflight === 'fallback') {
        return {
          ok: false,
          error: 'target session belongs to a different directory',
          shouldFallback: true,
        };
      }
      if (preflight === 'busy') {
        return {
          ok: false,
          error: 'target session is already running or resuming',
          shouldFallback: false,
        };
      }
      const result = await shareInFlight(resumeInFlight, input.sessionId, () => spawnResumedSession(
        input.sessionId,
        {
          automation: {
            directory: input.directory,
            initialPrompt: input.initialPrompt,
            environmentVariables: input.environmentVariables,
            exitAfterFirstTurn: input.exitAfterFirstTurn,
          },
        },
      ));
      return result.type === 'success'
        ? { ok: true, sessionId: result.sessionId }
        : {
          ok: false,
          error: result.type === 'error' ? result.errorMessage : `unexpected resume result: ${result.type}`,
          shouldFallback: !hasLiveDaemonChild(
            input.sessionId,
            pidToTrackedSession.values(),
            isPidAlive,
            ownsUnresolvedJob,
          ),
        };
    };

    // Local idle guard config for policy-initiated (if-idle) stops. Read once;
    // env overrides are picked up on daemon restart, same as other knobs.
    const idleStopGuardConfig = readIdleStopGuardConfig(process.env);
    /**
     * On a managed runtime every session is a managed generation, so no session
     * here may be stopped by signalling its pid.
     */
    const managedRuntimeActive = managedIdentity.status === 'active';
    // Recovered sessions haven't had a chance to report runtime to this daemon
    // yet — the guard measures their report silence from this moment, not from
    // their (possibly days-old) session start.
    const daemonStartedAt = Date.now();
    const sessionRetention = createSessionRetention({ home: configuration.happyHomeDir, children: () => getCurrentChildren().filter(session => isPidAlive(session.pid)) });

    // The entry `stopSession` below would pick, without touching it. Same two
    // conditions on purpose: the verification must snapshot the process the
    // stop will signal, not a different one.
    const findStopTarget = (sessionId: string): { pid: number; session: TrackedSession } | undefined => {
      for (const [pid, session] of pidToTrackedSession.entries()) {
        if (session.happySessionId === sessionId ||
          (sessionId.startsWith('PID-') && pid === parseInt(sessionId.replace('PID-', '')))) {
          return { pid, session };
        }
      }
      return undefined;
    };

    // Stop a session by sessionId or PID fallback.
    //
    // `context.mode` decides enforcement: 'force' (the default for user actions)
    // stops unconditionally; 'if-idle' — inferred for any idle/cleanup policy
    // source — first re-validates against the session's locally-observed activity
    // so a stale or wrong policy decision cannot kill a session the user is using.
    const stopSession = (sessionId: string, context?: StopSessionContext): StopSessionResult => {
      const mode = resolveStopSessionMode(context);
      logger.debug(`[DAEMON RUN] Attempting to stop session ${sessionId}`, {
        source: context?.source,
        reason: context?.reason,
        mode,
      });

      // Try to find by sessionId first
      for (const [pid, session] of pidToTrackedSession.entries()) {
        if (session.happySessionId === sessionId ||
          (sessionId.startsWith('PID-') && pid === parseInt(sessionId.replace('PID-', '')))) {

          if (mode === 'if-not-busy') {
            const decision = evaluateBusyOnlyStopGuard({ runtime: session.runtime });
            if (!decision.allow) {
              logger.debug(
                `[session-idle-guard] sessionId=${sessionId} source=${context?.source ?? 'unknown'} decision=deny guard=${decision.guard} mode=if-not-busy`,
              );
              return { stopped: false, reason: 'active', guard: decision.guard, activity: decision.activity };
            }
          } else if (mode === 'if-idle') {
            let retention;
            try { retention = session.happySessionId ? sessionRetention.record(session.happySessionId) : undefined; }
            catch {
              if (context?.source !== 'session-zombie-sweep') return { stopped: false, reason: 'active', guard: 'retention-store-unavailable', activity: { thinking: false, hasOpenToolCall: false, pendingUserInput: false } };
            }
            const decision = evaluateIdleStopGuard({
              retention,
              runtime: session.runtime,
              sessionStartedAt: sessionStartTimes.get(pid),
              daemonStartedAt,
              startedBy: session.startedBy,
              ...(session.terminalAttach ? { terminalAttach: true } : {}),
              adoptedAt: pidToAdoptedAt.get(pid),
              now: Date.now(),
              config: idleStopGuardConfig,
            });
            if (!decision.allow) {
              logger.debug(
                `[session-idle-guard] sessionId=${sessionId} source=${context?.source ?? 'unknown'} decision=deny guard=${decision.guard}`,
              );
              return { stopped: false, reason: 'active', guard: decision.guard, activity: decision.activity };
            }
            logger.debug(
              `[session-idle-guard] sessionId=${sessionId} source=${context?.source ?? 'unknown'} decision=allow`,
            );
          }

          autonomousQualityGateRegistry.noteSessionStopped(session.happySessionId ?? sessionId);
          preserveSessionForResume(session, `stop-session:${context?.source ?? mode}`);

          const managedRoute = decideManagedStopRoute({
            managedRuntimeActive,
            key: managedGenerationForPid.get(pid),
          });
          const managedKey = managedRoute.route === 'supervisor' ? managedRoute.key : undefined;
          if (managedRoute.route === 'refuse') {
            /*
             * A managed runtime's sessions are managed generations. This one is
             * not in the map — a daemon restart hydrates tracked sessions from
             * disk but not the generation identity, which is the supervisor's
             * to hold. Falling through would signal the pid, which stops
             * neither the generation's tools nor its broker and proves nothing.
             *
             * Refused rather than guessed: `managed:stop` carries the verified
             * run identity and is the way to stop it.
             */
            logger.debug(`[managed] refusing a PID-only stop for ${sessionId}: generation identity unknown`);
            return { stopped: false, reason: 'managed-generation', detail: managedRoute.detail };
          }
          if (managedKey) {
            /*
             * `process.kill(pid)` here would be a lie in two directions: the
             * generation's tools run in its cgroup under a different uid and
             * would survive, and nothing observes emptiness, so a "stopped"
             * would be reported for a run still holding the volume. The
             * supervisor kills the generation and proves it empty, and the
             * launcher takes that run's broker down with it.
             *
             * Tracking is left in place. Removing it on an unproven stop is
             * how a live child becomes invisible to the next sweep.
             */
            // Stopped generations do not get to keep reporting.
            managedReportAuthority.revoke(managedKey);
            void stopManagedGeneration({ backend: managedFencingBackend, key: managedKey })
              .then((outcome) => {
                logger.debug(
                  `[managed] supervisor stop for ${sessionId}: stopped=${outcome.stopped} detail=${outcome.detail}`,
                );
              })
              /*
               * The transport can reject. Left unhandled it takes the daemon
               * down (a single unhandled rejection is fatal here), and the
               * failure would be invisible either way. Tracking stays, so the
               * next stop or sweep tries again.
               */
              .catch((error) => {
                logger.debug(
                  `[managed] supervisor stop for ${sessionId} failed: ${error instanceof Error ? error.name : 'unknown'}`,
                );
              });
            return { stopped: false, reason: 'managed-generation', detail: 'supervisor-stop-requested' };
          }

          if (standaloneWindows) {
            if (!standaloneWindows.owner.ownsRoot(pid)) {
              return { stopped: false, reason: 'standalone-unowned', detail: 'native-owner-unavailable' };
            }
            if (!standaloneWindows.owner.canDrainRoot(pid)) {
              return { stopped: false, reason: 'standalone-blocked', detail: 'drain-admission-closed' };
            }
            void standaloneWindows.owner.stopRoot(pid).then(evidence => {
              logger.debug('[DAEMON RUN] Windows session drain result', { pid, ...evidence });
            }).catch(() => logger.warn('[DAEMON RUN] Windows session drain remains blocked'));
            // Keep root tracking until native evidence; never signal a helper or a reused PID.
            return { stopped: false, reason: 'standalone-drain', detail: 'native-exit-pending' };
          }

          // Only a process that was actually signalled is on its way out; one the
          // signal missed keeps running and must stay adoptable.
          let signalSent = false;
          if (session.startedBy === 'daemon' && session.childProcess) {
            try {
              signalSent = session.childProcess.kill('SIGTERM');
              logger.debug(`[DAEMON RUN] Sent SIGTERM to daemon-spawned session ${sessionId}`);
            } catch (error) {
              logger.debug(`[DAEMON RUN] Failed to kill session ${sessionId}:`, error);
            }
          } else {
            // For externally started sessions, try to kill by PID
            try {
              process.kill(pid, 'SIGTERM');
              signalSent = true;
              logger.debug(`[DAEMON RUN] Sent SIGTERM to external session PID ${pid}`);
            } catch (error) {
              logger.debug(`[DAEMON RUN] Failed to kill external session PID ${pid}:`, error);
            }
          }

          if (signalSent && session.happySessionId) {
            pidToStoppedSessionId.set(pid, session.happySessionId);
            if (isIdleReaperIdleStop(context) && session.happySessionMetadataFromLocalWebhook?.source === 'channel') {
              idleStoppedChannelChildren.add(session);
            }
          }
          pidToTrackedSession.delete(pid);
          recoveredPendingSpawnStartedAt.delete(pid);
          sessionStartTimes.delete(pid);
          pidToAdoptedAt.delete(pid);
          persistTrackedSessions();
          logger.debug(`[DAEMON RUN] Removed session ${sessionId} from tracking`);
          return { stopped: true };
        }
      }

      logger.debug(`[DAEMON RUN] Session ${sessionId} not found`);
      return { stopped: false, reason: 'not-found' };
    };

    // `stopped: true` above only means a SIGTERM was attempted — the kill call
    // is wrapped in a catch — and never that anything exited. A caller that
    // deletes the project next needs the stronger answer, so this variant
    // snapshots the session's process tree first and then watches those exact
    // processes exit.
    // It sends no signal of its own and never answers 'exited' without evidence.
    const sessionExitProbe = createProcProcessProbe(createProcFs());
    const stopSessionWithExitVerification = (sessionId: string, context?: StopSessionContext) =>
      stopSessionWithVerifiedExit({
        findTarget: () => {
          const target = findStopTarget(sessionId);
          return target ? { pid: target.pid, token: target.session } : undefined;
        },
        stop: () => stopSession(sessionId, context),
        probe: sessionExitProbe,
      });

    // Handle child process exit — preserve session data for resume
    const resumeForBrowserAttention = async ({ sessionId, directory, text, localId }: HeldBrowserAttention): Promise<boolean> => {
      // A concurrent resume owns a different prompt; retry attention after its webhook.
      if (resumeInFlight.has(sessionId)) throw new Error('Attention session resume is already in progress');
      const result = await resumeSession(sessionId, {
        environmentVariables: requestEnvironments.recall(sessionId),
        automation: { directory, initialPrompt: text, exitAfterFirstTurn: true,
          environmentVariables: { HAPPY_INITIAL_PROMPT_LOCAL_ID: localId } },
      });
      if (result.type !== 'success') logger.debug(`[agent-browser] attention resume failed session=${sessionId}`);
      return result.type === 'success';
    };
    const resumeHeldBrowserAttention = async (attention: HeldBrowserAttention): Promise<void> => {
      for (let attempt = 1; attempt <= 5; attempt++) {
        try {
          const resumed = await resumeForBrowserAttention(attention);
          logger.debug(`[agent-browser] held attention ${resumed ? 'resumed' : 'not resumed'} at exit sessionId=${attention.sessionId} localId=${attention.localId}`);
          return;
        } catch {
          await new Promise((resolve) => setTimeout(resolve, 2_000 * attempt));
        }
      }
      logger.debug(`[agent-browser] held attention dropped after retries sessionId=${attention.sessionId}`);
    };

    const onChildExited = (pid: number) => {
      const scopeSessionId = pidToTrackedSession.get(pid)?.happySessionId;
      if (scopeSessionId) writeScopeRuntime?.sessionEnded(scopeSessionId);
      const tracked = pidToTrackedSession.get(pid);
      if (tracked) chatAttachmentExecutions.revoke(tracked);
      if (tracked?.agentEnvironment?.[PERSONAL_ENDPOINT_BINDING_ENV]) void releasePersonalEndpointEnvironment(tracked.agentEnvironment).catch(() => logger.warn('[personal-llm] relay cleanup failed'));
      // A managed attempt's child is gone: its receipt records the exit (L1b).
      // An exit that cannot be recorded yet is the handlers' own obligation
      // (retried on maintenance), so tracking is released here regardless.
      if (managedNoteChildExited?.(pid) === 'deferred') {
        logger.debug(`[DAEMON RUN] Child exit of PID ${pid} not yet on a receipt; deferred`);
      }
      if (tracked?.happySessionId) autonomousQualityGateRegistry.noteSessionStopped(tracked.happySessionId);
      if (tracked?.happySessionId) appWarmTurnGrants.forget(tracked.happySessionId);
      // Process exit revokes execution grants only; the broker's orphan TTL preserves tasks for resume.
      if (tracked?.happySessionId) void browserTaskBroker?.revoke({ agentSessionId: tracked.happySessionId }).catch(reportBrowserTaskRevokeFailure);
      const preservedForResume = tracked ? preserveSessionForResume(tracked, `process-exit:${pid}`) : false;
      if (!preservedForResume) {
        logger.debug(`[DAEMON RUN] Removing exited process PID ${pid} from tracking`);
        removeDeferredContinuationContextFile(tracked?.deferredContinuationContextFile);
      }
      pidToTrackedSession.delete(pid);
      // No longer in use: an organization account a group sync kept for this session may go now (specs/claude-setup-token-managed-sync).
      try {
        const bound = readSetupTokenResumeSelection(tracked?.agentEnvironment);
        if (bound) releaseSetupTokenAccounts([bound.binding.managedAccountId]);
      } catch { /* a corrupt record held nothing back */ }
      recoveredPendingSpawnStartedAt.delete(pid);
      sessionStartTimes.delete(pid);
      pidToAdoptedAt.delete(pid);
      pidToStoppedSessionId.delete(pid);
      if (tracked?.happySessionId) resumeCursorPersistedAt.delete(tracked.happySessionId);
      persistTrackedSessions();
      const heldAttention = tracked?.happySessionId ? heldBrowserAttentions.take(tracked.happySessionId) : undefined;
      if (heldAttention && preservedForResume) void resumeHeldBrowserAttention(heldAttention);
      else if (heldAttention) logger.debug(`[agent-browser] held attention dropped: session not resumable sessionId=${heldAttention.sessionId}`);
      if (tracked?.userHomeDir) {
        const homeDir = tracked.userHomeDir;
        if (preservedForResume) {
          // 2026-07-23 incident (path a): deleting the staged credentials here
          // made a later resume spawn the child under the DAEMON's account —
          // its sync then 404'd against the user-owned session. A resumable
          // session keeps its staged identity; cleanup happens when the
          // session is removed from the resumable set or via the startup sweep.
          logger.debug(`[DAEMON RUN] Keeping staged user home dir ${homeDir} for resumable session ${tracked.happySessionId}`);
        } else {
          // Small delay lets the child flush any final writes before we unlink.
          setTimeout(() => {
            unstageUserCredentials(homeDir).then(
              () => logger.debug(`[DAEMON RUN] Unstaged user home dir ${homeDir}`),
              (err) => logger.debug(`[DAEMON RUN] Failed to unstage ${homeDir}: ${err instanceof Error ? err.message : String(err)}`),
            );
          }, 100);
        }
      }
    };

    // Per-project port registry (30000-40000), persisted at configuration.portRegistryFile
    const portRegistry = createPortRegistry({ filePath: configuration.portRegistryFile });

    // Scheduled automations (daemon/automations/). 기동 시 rebase는 다운타임
    // 동안 지나간 예정 시각의 소급 실행을 막는다(R8) — replaceAll로 즉시 반영.
    // 실행 틱은 아래 하트비트 루프에 얹힌다(별도 타이머 없음).
    const automationStore = createAutomationStore({ filePath: configuration.automationsFile });
    const serverAutomationCache = createServerAutomationCache({
      filePath: contextIsolationHostEnabled ? join(configuration.happyHomeDir, 'server-automations.context-v6.json') : configuration.serverAutomationsCacheFile,
      ...(contextIsolationHostEnabled ? { format: 'isolated-v6' as const } : {}),
    });
    const serverAutomationRuntimeStore = createServerAutomationRuntimeStore({
      filePath: configuration.serverAutomationsRuntimeFile,
    });
    // Saycode specs/_archive/automation-result-delivery — results and failure alerts for a paired messenger
    // conversation. The channel host started further down sends them; until then nothing can.
    let automationDeliverySend: ((request: AutomationDeliveryRequest, onRefused: (code: string) => void) => Promise<AutomationDeliveryOutcome>) | null = null;
    // Saycode specs/automation-result-delivery-shared-pc R4 — set once the server connection exists below.
    let automationDeliveryRecord: ((runId: string, code: string | null) => void) | null = null;
    // Saycode specs/scheduled-usage-limit-hold — keyed to the login sessions on this PC share.
    const usageLimitHolds = createUsageLimitHolds({
      readAccount: async () => {
        const account = await readLiveOauthAccount({ env: process.env, homeDir: os.homedir(), readFile: (file) => fs.readFile(file, 'utf8') });
        return account && JSON.stringify([account.email, account.organizationUuid]);
      },
      now: () => Date.now(),
    });
    const automationDelivery = createAutomationDeliveryCoordinator({
      machineId,
      hitUsageLimit: usageLimitHolds.hitLimit,
      store: createAutomationDeliveryStore({ filePath: join(configuration.happyHomeDir, 'automation-delivery.json') }),
      payloadFor: (automationId) => {
        const automation = serverAutomationCache.read().automations.find((item) => item.automationId === automationId);
        if (!automation) return null;
        try {
          return trustedServerAutomationPayload(automation, {
            machineSecretKey: machineAutomationKey.secretKey,
            trust: payloadTrust,
            machineId,
            onUnauthenticated: () => recordUnauthenticated(`automation ${automation.automationId}@${automation.revision}`),
          });
        } catch {
          return null;
        }
      },
      send: (request, onRefused) => automationDeliverySend?.(request, onRefused) ?? Promise.resolve('unsupported' as const),
      recordRefusal: (runId, code) => automationDeliveryRecord?.(runId, code),
      now: () => Date.now(),
      logDebug: (message) => logger.debug(`[DAEMON RUN] ${message}`),
    });
    const storedAutomations = automationStore.list();
    const rebasedAutomations = rebaseAutomationsOnLaunch(storedAutomations, Date.now());
    // 참조가 그대로면 rebase 대상이 없었다는 뜻 — 쓰지 않는다. 자동화를 쓰지 않는
    // 사용자에게 빈 파일을 만들지 않고, 손상된 파일을 조사 전에 덮지도 않는다.
    if (rebasedAutomations !== storedAutomations) {
      automationStore.replaceAll(rebasedAutomations);
    }
    // 스크립트 cwd 검증 루트 — apiMachine의 머신 RPC 표면과 같은 규칙.
    const automationAllowedRoot = resolveDaemonAllowedRoot(process.env, os.homedir());
    // 겹침 가드(R5)용: 데몬이 추적 중인 자식 세션의 프로세스 생존 여부.
    const isAutomationSessionRunning = (sessionId: string): boolean => {
      for (const [pid, session] of pidToTrackedSession.entries()) {
        if (session.happySessionId === sessionId) return ownsUnresolvedJob(pid) || isPidAlive(pid);
      }
      return false;
    };
    // 예약 대기 게이트(aplus-dev-studio-desktop #2196)용: 자식 세션이 직접 보고한 사용자 입력 대기
    // (열린 AskUserQuestion 또는 agentState.requests의 권한·계획 승인 — apiSession.reportDaemonRuntime).
    const isAutomationSessionWaitingForUser = (sessionId: string): boolean => {
      for (const session of pidToTrackedSession.values()) {
        if (session.happySessionId === sessionId) return session.runtime?.pendingUserInput === true;
      }
      return false;
    };
    const isAutomationDirectoryInUse = (directory: string): boolean => {
      return isGithubTriggerWorktreeDirectoryInUse({
        directory,
        sessions: pidToTrackedSession,
        isPidAlive: pid => ownsUnresolvedJob(pid) || isPidAlive(pid),
      });
    };
    const spawnAutomationSession = async (
      input: {
        directory: string;
        initialPrompt: string;
        createdByAccountId: string | null;
        sessionSource?: SessionSource;
        agent: 'claude' | 'codex' | 'gemini' | 'grok' | 'openclaw' | 'opencode';
        model?: string;
        effort?: string;
        permissionMode?: 'read-only';
        mcpSpawnContext?: AutomationMcpSpawnContext;
        expectedConnectors?: string[];
        filterInheritedCredentials?: boolean;
        environmentVariables?: Record<string, string>;
      },
    ): Promise<{ ok: true; sessionId: string } | { ok: false; error: string }> => {
      const result = await spawnSession({
        machineId,
        directory: input.directory,
        agent: input.agent,
        model: input.model,
        effort: input.effort,
        initialPrompt: input.initialPrompt,
        exitAfterFirstTurn: input.agent === 'claude' || input.agent === 'codex',
        ...(input.permissionMode ? { permissionMode: input.permissionMode } : {}),
        // 세션 자체는 데몬 소유자 자격증명으로 등록된다(자동화에 사용자 토큰을
        // 저장하지 않는다 — credentials-at-rest 금지). 귀속 표시만 넘긴다.
        createdByAccountId: input.createdByAccountId ?? undefined,
        ...(input.sessionSource ? { sessionSource: input.sessionSource } : {}),
        filterInheritedCredentials: input.filterInheritedCredentials,
        environmentVariables: input.environmentVariables,
        expectedConnectors: input.expectedConnectors,
        // specs/agent-browser-shared-profiles — binds the run to its principal's browser profile on a shared machine.
        ...(input.mcpSpawnContext?.browserAttestation ? { browserAttestation: input.mcpSpawnContext.browserAttestation } : {}),
      }, input.mcpSpawnContext);
      if (result.type === 'success') {
        return { ok: true, sessionId: result.sessionId };
      }
      return {
        ok: false,
        error: result.type === 'error' ? result.errorMessage : `unexpected spawn result: ${result.type}`,
      };
    };
    // detach 실행 + 자체 리엔트런시 가드(heartbeatRunning과 별개) — spawn의
    // webhook 대기(최대 60초×due 수)가 하트비트의 나머지 임무를 막지 않게.
    const automationTickRunner = createAutomationTickRunner({
      runTick: () => standaloneWindows ? Promise.resolve() : runAutomationTick({
        store: automationStore,
        now: Date.now(),
        reserveLegacyDispatch,
        runScript: (input) => runAutomationScript({ ...input, allowedRoot: automationAllowedRoot, admitSubprocess }),
        spawnSession: spawnAutomationSession,
        isSessionRunning: isAutomationSessionRunning,
        isSessionWaitingForUser: isAutomationSessionWaitingForUser,
        logDebug: (message) => logger.debug(`[DAEMON RUN] ${message}`),
      }),
      logDebug: (message) => logger.debug(`[DAEMON RUN] ${message}`),
    });

    // Prepare/migrate the token before exposing the helper manifest. Chrome
    // can launch the helper as soon as the manifest exists, and must not race
    // legacy-token migration by creating a different machine-wide token.
    const nativeMessagingHelperPath = join(projectPath(), 'bin', 'happy-browser-native-host.mjs');
    const nativeMessaging = await prepareBrowserNativeMessaging({
      readToken: () => readOrCreateBrowserBridgeToken(configuration.browserBridgeTokenFile, {
        migrateFrom: configuration.legacyBrowserBridgeTokenFile
      }),
      registerHost: () => registerBrowserNativeHost({
        platform: process.platform,
        homeDir: os.homedir(),
        extensionId: resolveExtensionId(resolveExtensionDir()),
        helperPath: nativeMessagingHelperPath,
      }),
      // Browser control can still be paired manually through `happy browser`.
      // A registration failure must not take the whole daemon down.
      onRegistrationError: (err) => logger.debug(`[DAEMON RUN] Browser Native Messaging host registration failed: ${err instanceof Error ? err.message : String(err)}`),
    });
    if (nativeMessaging.manifestPath) {
      logger.debug(`[DAEMON RUN] Browser Native Messaging host registered at ${nativeMessaging.manifestPath}`);
    }

    // Chrome extension bridge (specs/chrome-extension-bridge/). Listens on a
    // fixed loopback port because the extension cannot read daemon.state.json
    // to discover an ephemeral one. A bind failure (port taken) must not take
    // the daemon down — browser control is unavailable until the port is released, then retried.
    const browserSessionBroker = !standaloneWindows && process.env.HAPPY_BROWSER_BROKER_SOCKET
      ? new BrowserSessionBrokerClient(process.env.HAPPY_BROWSER_BROKER_SOCKET)
      : null;
    const browserSetupPolicyFile = join(configuration.happyHomeDir, 'browser-local-setup.v1.json');
    const browserSetupPolicy = await readBrowserSetupPolicy(browserSetupPolicyFile).catch(() => {
      logger.warn(`[DAEMON RUN] BROWSER_SETUP_POLICY_CORRUPT: ${browserSetupPolicyFile} could not be read; browser bridge disabled until it is repaired or removed`);
      return null;
    });
    const browserBridge = new BrowserBridge({
      authToken: nativeMessaging.token,
      setupPolicy: browserSetupPolicy ?? {},
      ...(browserSessionBroker ? {
        onViewerActivity: (viewerKey: string) => {
          void browserSessionBroker.request({ op: 'touch', viewerKey }).then((response) => {
            if (!response.ok) logger.debug(`[DAEMON RUN] Browser bridge activity touch failed: ${response.code}`);
          }).catch((error) => {
            logger.debug(`[DAEMON RUN] Browser bridge activity touch failed: ${error instanceof Error ? error.message : String(error)}`);
          });
        },
      } : {}),
    });
    // Offered only while this daemon owns the bridge port: another daemon's extension connection
    // could otherwise complete a pairing this daemon reports and revokes.
    let browserLocalSetup = shouldEnableBrowserLocalSetup({
      policy: browserSetupPolicy,
      host: resolveBrowserBridgeHost(process.env),
    })
      ? new BrowserLocalSetup({
        bridge: browserBridge, readToken: async () => nativeMessaging.token,
        port: DEFAULT_BROWSER_BRIDGE_PORT, extension: localBrowserExtensionMetadata,
        persistPolicy: policy => writeBrowserSetupPolicy(browserSetupPolicyFile, policy),
        extensionScope: (signal, projectCaller) => fetchBrowserExtensionScope({
          origin: readTrustedStudioOrigin(process.env), machineId, token: credentials.token, signal, projectCaller,
        }),
        settingsScope: async (token, studioOrigin, signal) => {
          const origin = readTrustedStudioOrigin(process.env);
          if (studioOrigin !== origin) throw new Error('SCOPE_UNAVAILABLE');
          return (await fetchBrowserExtensionScope({ origin, machineId, token, signal })).viewerKey;
        },
      }) : undefined;
    let stopBrowserBridge: () => Promise<void> = async () => {};
    // Chrome's native host finds this daemon through this record when its home is not a documented one.
    const recordBrowserBridgeOwner = () => writeBrowserBridgeOwnerHome(os.homedir(), configuration.happyHomeDir)
      .catch(error => logger.warn(`[DAEMON RUN] Browser bridge owner not recorded; extension connection may not find this daemon: ${error instanceof Error ? error.message : String(error)}`));
    try {
      if (browserSetupPolicy !== null) {
        const bridgeHost = resolveBrowserBridgeHost(process.env);
        const setupCandidate = browserLocalSetup;
        const bridgeServer = await startBrowserBridgeServer({
          bridge: browserBridge,
          port: DEFAULT_BROWSER_BRIDGE_PORT,
          host: bridgeHost
          ,consumeSetup: setupCandidate ? id => setupCandidate.consume(id) : undefined
        });
        stopBrowserBridge = bridgeServer.stop;
        if (setupCandidate) await recordBrowserBridgeOwner();
        if (bridgeHost !== '127.0.0.1') {
          logger.debug(`[DAEMON RUN] Browser bridge bound to ${bridgeHost} (HAPPY_BROWSER_BRIDGE_HOST) — not loopback-only`);
        }
      }
    } catch (err) {
      logger.debug(`[DAEMON RUN] Browser bridge failed to start on ${DEFAULT_BROWSER_BRIDGE_PORT}: ${err instanceof Error ? err.message : String(err)}`);
      // Local setup follows port ownership: its routes refuse while another process holds the port
      // and open once this daemon takes it over, so an owner that lost the port across a restart gets it back.
      if ((err as NodeJS.ErrnoException)?.code === 'EADDRINUSE') {
        const setupCandidate = browserLocalSetup;
        stopBrowserBridge = retryBrowserBridgeServer({
          bridge: browserBridge, port: DEFAULT_BROWSER_BRIDGE_PORT, host: resolveBrowserBridgeHost(process.env),
          consumeSetup: setupCandidate ? id => setupCandidate.consume(id) : undefined,
          onListening: setupCandidate ? recordBrowserBridgeOwner : undefined,
        }).stop;
      } else {
        browserLocalSetup = undefined;
      }
    }

    // /terminal (local-direct) needs the machine's E2EE key to decrypt open
    // params / encrypt frames the same way the relay path does, but the
    // machine object below doesn't exist until `api.getOrCreateMachine()`
    // resolves, well after this server starts — a ref the terminal route
    // reads lazily, rather than reordering daemon startup around it.
    let deviceEnrollment: ReturnType<typeof createDeviceEnrollment> | null = null;
    let machineEncryptionForTerminalWs: { encryptionKey: Uint8Array; encryptionVariant: 'legacy' | 'dataKey'; machineId: string; strict: boolean } | null = null;
    // Saycode app specs/mobile-webview-agent: set once the machine socket exists; the phone verifies this machine's data key.
    let agentBrowserPhoneRelay: ReturnType<typeof createAgentBrowserPhoneRelay> | null = null;
    // Saycode Desktop specs/terminal-remote-work-pc: `happy scode` here, approved on the person's Desktop elsewhere.
    let scodeDesktopRelay: ScodeDesktopRelay | null = null;

    writeScopeRuntime = await createSessionWriteScopeRuntime({
      readToken: async session => session.userHomeDir ? readStagedTokenFromHomeDir(session.userHomeDir) : credentials.token,
      machineId, env: writeScopeHostEnvironment, managed: managedIdentity.status === 'active' || Boolean(standaloneWindows),
      findSession: findTrackedSessionById,
      preserve: session => preserveSessionForResume(session, 'session-write-scope'),
      resume: (id, environment, validate) => spawnResumedSession(id, { writeScopeEnvironment: environment, writeScopeValidate: validate }),
    }).catch(() => {
      logger.warn('[session-write-scope] Approval broker unavailable; support disabled');
      return null;
    });

    // Assigned once the AI credential runtime exists; the control server asks for it per request.
    let setupTokenAccountSwitch: SetupTokenAccountSwitch | null = null;
    // Start control server
    // R18: read once here — the shutdown path must never run `ps`.
    const bundlePath = join(projectPath(), 'dist', 'index.mjs');
    const daemonIdentity = await readOwnDaemonIdentity(bundlePath);
    // The restart drain is built once its inputs (runners, activity) exist; until then the
    // control routes answer `not-ready` (aplus codexcli-daemon-restart-drain T9).
    let restartDrainRuntime: DaemonRestartDrainRuntime | null = null;
    const restartDrainControlPort: RestartDrainControlPort = {
      instanceId: `${daemonIdentity.pid}:${daemonIdentity.startedAt ?? 'unknown'}`,
      begin: (request) => restartDrainRuntime?.controlPort.begin(request) ?? { ok: false, code: 'not-ready' },
      status: (operationId) => restartDrainRuntime?.controlPort.status(operationId) ?? null,
      stopBlocked: () => restartDrainRuntime?.controlPort.stopBlocked() ?? false,
      handingOff: () => restartDrainRuntime?.controlPort.handingOff() ?? false,
    };
    // aplus terminal-survive-runner-restart: PTYs in detached workers that outlive this daemon (opt-in, HR11).
    const terminalWorkers = new TerminalWorkerHost({
      happyHome: configuration.happyHomeDir,
      enabled: !standaloneWindows && terminalWorkersEnabled(),
      log: (message) => logger.debug(message),
    });
    const localControlRoot = resolveDaemonAllowedRoot(process.env, os.homedir());
    const localControlApprovedRoots = resolveDaemonApprovedRoots(process.env, configuration.happyHomeDir);
    const localSkillMachineType = createMachineTypeMarker({ home: configuration.happyHomeDir, machineId });
    const newLocalSkillCatalog = () => createCodexSkillListHandler({ machineId, allowedRoot: localControlRoot,
      approvedRoots: () => localControlApprovedRoots?.() ?? [], isOrganizationMachine: async () => false,
      localLoginOnly: true, createClient: () => new CodexAppServerClient() });
    const localCodexSkills = process.platform === 'darwin' && !managedRuntimeActive ? createLocalCodexSkillControl({
      machineId,
      permitsUse: async () => launchReadiness.isReady() && await localSkillMachineType.read() !== 'shared' && (await readSettings()).machineType !== 'shared',
      sessionActive: id => getCurrentChildren().some(child => child.happySessionId === id && child.happySessionMetadataFromLocalWebhook?.flavor === 'codex'),
      // A chooser in another window can load without rejecting a user's send.
      list: newLocalSkillCatalog(),
      verifySelection: newLocalSkillCatalog(),
      directory: cwd => approvedCodexSkillDirectory(cwd, localControlRoot, localControlApprovedRoots?.() ?? []).catch(() => null),
    }) : undefined;
    const { port: controlPort, stop: stopControlServer, controlSecret, adoptTerminals } = await startDaemonControlServer({
      ...(managedRuntimeActive ? {} : { sessionRetention }),
      localCodexSkills,
      terminalWorkers,
      takeAppWarmTurnGrant: (sessionId, launchToken) => appWarmTurnGrants.take(sessionId, launchToken),
      restartDrain: restartDrainControlPort,
      canRefreshCodexRunner: () => {
        if (!launchReadiness.isReady() || !restartDrainRuntime) return null;
        if (launchReadiness.restartDeadline() !== null || restartDrainRuntime.controller.current()) return false;
        const { inTurnCount, automationCount, openTerminalCount } = getRestartDrainActivity();
        return inTurnCount === 0 && automationCount === 0 && openTerminalCount === 0;
      },
      getCallerLaunches: () => callerLaunches,
      ...(admitSubprocess ? { admitSubprocess, reserveLegacyDispatch } : {}),
      getSetupTokenAccountSwitch: () => setupTokenAccountSwitch,
      stageChatAttachmentLaunch: input => stageChatAttachmentLaunch?.(input) ?? Promise.resolve(null),
      readChatAttachmentExecution: chatAttachmentExecutions.read,
      getChildren: getCurrentChildren,
      stopSession,
      spawnSession: requestEnvironments.rememberSpawn(spawnSessionAdmitted),
      requestShutdown: () => requestShutdown('happy-cli'),
      onHappySessionWebhook,
      onHappySessionRuntime,
      onAutomationTurnResult: (sessionId, result) => {
        void automationDelivery.turnFinished({ sessionId, result })
          .catch((error) => logger.debug(`[DAEMON RUN] [automation-delivery] turn result not handled: ${error}`));
      },
      onUsageLimit: usageLimitHolds.report,
      portRegistry,
      browserBridge,
      browserLocalSetup,
      ...(personalBrowserWatch ? { desktopBrowserLogin: {
        status: () => ({ protocol: 1, machineId, loginId: personalDesktopLogin?.loginId ?? null, cookieImport: 1 }),
        adminSocket: () => readPersonalBrowserRuntime({ machineId, studioOrigin: readTrustedStudioOrigin(process.env), token: () => credentials.token, log: () => {} })?.adminSocket,
        attach: async (input: unknown) => {
          const descriptor = desktopBrowserLoginDescriptor.parse(input);
          const runtime = readPersonalBrowserRuntime({ machineId, studioOrigin: readTrustedStudioOrigin(process.env), token: () => credentials.token, log: () => {} });
          if (!runtime) throw new Error('DESKTOP_BROWSER_LOGIN_UNAVAILABLE');
          await checkDesktopBrowserLoginSocket(descriptor);
          await createDesktopBrowserLoginClient(descriptor, runtime.loginScope).check();
          if (personalDesktopLogin?.loginId === descriptor.loginId) return;
          personalDesktopLogin = descriptor;
          await personalBrowserWatch.refresh();
        },
      } } : {}),
      // 제어 서버의 파일 접근도 같은 잠금 정책을 따른다(HAPPY_RPC_ALLOWED_ROOT).
      allowedRoot: localControlRoot,
      approvedRoots: localControlApprovedRoots,
      standaloneDrain: standaloneWindows?.drain,
      writeScopeRuntime,
      managedRuntime: managedIdentity.status === 'active',
      /*
       * Without this the control server refuses every managed report with
       * `no-launch-verifier` — the loopback bearer is readable by the agent's
       * own tools, so a report is only trusted once the launch registry says
       * which launch made it. The registry is filled at `register`, between
       * the supervisor's two phases, so a report can only arrive after the
       * launch it claims exists.
       */
      verifyManagedReport: async (claim) => managedReportVerifier(claim),
      getMachineEncryption: () => machineEncryptionForTerminalWs,
      getAgentBrowserPhoneRelay: () => agentBrowserPhoneRelay,
      getScodeDesktopRelay: () => scodeDesktopRelay,
      getDeviceEnrollment: () => deviceEnrollment,
    });

    // The managed launch path hands this to each child with its credential.
    managedControlPortValue = controlPort;

    // HR2·HR6: before the state file names this daemon's port, so a reconnecting app's attach
    // finds the adopted terminals already registered.
    try {
      adoptTerminals(await terminalWorkers.start());
    } catch (error) {
      logger.debug(`[TERMINAL-WORKER] adoption failed: ${error instanceof Error ? error.message : String(error)}`);
    }

    // Write initial daemon state (no lock needed for state file)
    const fileState: DaemonLocallyPersistedState = {
      pid: process.pid,
      ...(standaloneWindows?.candidateId ? { windowsCandidateId: standaloneWindows.candidateId } : {}),
      ...(standaloneWindows ? { windowsProcessIdentity: standaloneWindows.windowsProcessIdentity } : {}),
      httpPort: controlPort,
      startTime: new Date().toLocaleString(),
      startedWithCliVersion: packageJson.version,
      daemonLogPath: logger.logFilePath,
      state: 'running',
      trackedSessions: serializeTrackedSessions(),
      controlSecret,
      identity: daemonIdentity,
    };
    writeDaemonState(fileState);
    logger.debug('[DAEMON RUN] Daemon state written');
    stopLogHousekeeping = startLogHousekeeping({
      logsDir: configuration.logsDir,
      currentLogPath: logger.logFilePath,
      debug: (message, details) => logger.debug(message, details),
    });

    // Now that fileState is available, assign the real implementation
    persistTrackedSessions = () => {
      writeDaemonStateDebounced({
        ...fileState,
        state: 'running',
        lastHeartbeat: new Date().toLocaleString(),
        trackedSessions: serializeTrackedSessions(),
      });
    };

    // Capture the bundled CLI's mtime at startup so the heartbeat can detect
    // when npm replaces `dist/index.mjs` on disk (= the user ran `npm i -g happy`).
    // We previously compared disk `package.json.version` to our bundled version,
    // but that produced infinite restart loops (#1107) when the manifest version
    // diverged from the bundled version (e.g. `happy-coder@0.13.1` deprecation
    // stub bumped package.json without rebuilding dist). File mtime is a more
    // reliable signal: it only changes when the bundle is actually replaced.
    // R18: a changed size/mtime only triggers a hash; identical bytes (a reinstall
    // of the same build) are not a replacement and do not hand off.
    const bundleWatcher = daemonIdentity.executable ? createBundleReplacementWatcher(daemonIdentity.executable) : null;
    // Sessions are spawned from this file (dist/index.mjs, or src/index.ts under tsx): losing it is what breaks them.
    const spawnEntrypoint = resolveHappyCliSpawnCommand([]).entrypoint;
    const bundleRemovalWatcher = existsSync(spawnEntrypoint) ? createBundleRemovalWatcher(spawnEntrypoint, { graceMs: BUNDLE_REMOVAL_GRACE_MS }) : null;
    if (!bundleWatcher) {
      // dist/index.mjs not present (e.g. dev mode via tsx) — skip upgrade detection.
      logger.debug(`[DAEMON RUN] Bundle at ${bundlePath} not found; self-restart on upgrade disabled`);
    }

    // Prepare initial daemon state
    const initialDaemonState: DaemonState = {
      iosSimulatorAccess: process.platform === 'darwin' && !writeScopeRuntime && managedIdentity.status !== 'active'
        && readMachineSandboxPolicyMode() === 'owner-choice' ? 1 : undefined,
      status: 'offline',
      pid: process.pid,
      httpPort: controlPort,
      startedAt: Date.now(),
      mcpCallerGrantPublicKey: encodeBase64(mcpCallerGrantKeyPair.publicKey),
    };

    // Create API client
    //
    // A managed runtime gets a **different principal**, not the account client
    // with a different token: it may read the Machine the parent registered and
    // nothing else — no registration, no account push, no key derivation.
    const api = managedCredential?.ok
      ? ApiClient.managedMachine({
        machineId: managedCredential.credential.machineId,
        token: managedCredential.credential.token,
        machineKey: managedCredential.credential.machineKey,
        usageRecoveryRoot: managedIdentity.status === 'active' ? join(managedDaemonStateDir(managedIdentity.identity.stateDir), 'usage-spool') : undefined,
        // Validated against the server this process actually talks to. A
        // credential for another Happy is refused here rather than sent there.
        serverOrigin: managedCredential.credential.serverOrigin,
      })
      : await ApiClient.create(credentials);

    stopUsageRecovery = api.startUsageRecovery(async () => {
      const current = await readCredentials();
      return current !== null;
    }, id => {
      const encryption = sessionIdToFinishedSession.get(id)?.encryption;
      return encryption ? { sessionId: id, key: encryption.encryptionKey, variant: encryption.encryptionVariant } : null;
    }, async () => {
      if (managedIdentity.status !== 'active' || !managedCredential?.ok) return null;
      const current = readManagedDaemonCredential({ stateDir: managedIdentity.identity.stateDir,
        expectedMachineId: managedIdentity.identity.happyMachineId, now: Date.now(), deps: defaultProvisioningDeps });
      if (!current.ok || new URL(current.credential.serverOrigin).origin !== new URL(configuration.serverUrl).origin
        || !Buffer.from(current.credential.machineKey).equals(Buffer.from(managedCredential.credential.machineKey))) return null;
      return current.credential.token;
    }, readCredentials);

    // Get or create machine.
    //
    // Defence in depth. getOrCreateMachine already degrades to offline mode for
    // every failure it recognises, but this is the startup path: anything it
    // does not recognise lands in the outer catch, which is a straight
    // process.exit(1). A daemon that exits is a daemon that is not there to
    // restart itself, and the whole point of it is to be present — so no
    // registration failure whatsoever is worth dying for.
    //
    // The degraded state is safe but not self-repairing: metadata and daemon
    // state versions reconcile against the server on the next update, but
    // nothing re-runs registration for the life of the process, so if the row
    // was never created the socket RPCs keep failing until the daemon restarts.
    let machine: Machine;
    if (managedCredential?.ok) {
      /*
       * Attached, not registered, and **not degraded to offline**.
       *
       * The offline fallback below is right for a laptop: a person's daemon
       * should keep serving local work when the network is down. Here it would
       * mean a cloud runtime answering the parent about a machine registration
       * that may not exist — and the parent dispatches on that answer. So a
       * managed runtime that cannot reach its own Machine does not start.
       */
      machine = await api.attachRegisteredMachine();
      logger.debug(`[DAEMON RUN] Managed machine attached: ${machine.id}`);
    } else try {
      machine = await api.getOrCreateMachine({
        machineId,
        metadata: difficultyRoutingMachineMetadata,
        daemonState: initialDaemonState,
        serverPublicKey,
        machineControl: configuration.machineControl,
      });
      logger.debug(`[DAEMON RUN] Machine registered: ${machine.id}`);
    } catch (error) {
      if (api.usesWorkMachineExecutionGrant()) throw error;
      logger.debug('[DAEMON RUN] Machine registration failed unexpectedly, starting offline', error);
      machine = api.buildOfflineMachine({
        machineId,
        metadata: difficultyRoutingMachineMetadata,
        daemonState: initialDaemonState
      });
    }
    // Local-direct terminal (/terminal) only needs the locally-derived
    // encryption key, not server registration — set it either way so an
    // offline-degraded daemon still serves same-machine desktop clients.
    machineEncryptionForTerminalWs = {
      encryptionKey: machine.encryptionKey,
      encryptionVariant: machine.encryptionVariant,
      // terminal-binding-strict-design §4-6: the scope a bound direct open names, and whether a v1 open is refused.
      machineId: machine.id,
      strict: configuration.machineControl === 'strict',
    };
    if (!standaloneWindows) startDifficultyRoutingElectionPoll({
      host: difficultyRoutingHost,
      machineId: machine.id,
      hostProcessKeyId: difficultyRoutingHostKey.id,
      token: credentials.token,
    });

    // Create realtime machine session
    // Before the key load runs its ACL check over the device directory (see migrateLegacyDeviceState).
    // Best effort: if it fails, the key load below still fails closed and logs why.
    if (!managedRuntimeActive) await migrateLegacyDeviceState(configuration.happyHomeDir, machine.id)
      .then((renamed) => { if (renamed.length > 0) logger.debug('[DAEMON RUN] Legacy device state names', renamed); })
      .catch((error) => logger.debug('[DAEMON RUN] Legacy device state rename failed', error));
    const deviceKeys = managedRuntimeActive ? undefined : await loadOrCreateDeviceKeys(configuration.happyHomeDir, machine.id);
    // aplus specs/shared-machine-server-signing S6a — the type the registration claim reported, copied once and never rewritten.
    const machineTypeMarker = createMachineTypeMarker({ home: configuration.happyHomeDir, machineId: machine.id });
    const claimedMachineType = deviceKeys ? (await readSettings()).machineType : undefined;
    if (claimedMachineType === 'shared' || claimedMachineType === 'dedicated')
      await machineTypeMarker.record(claimedMachineType)
        .catch((error) => logger.debug('[DAEMON RUN] machine type marker not recorded', error));
    // S6 — a shared PC confirms a server-signed approval against the key its trusted Studio origin serves.
    const autoConfirmOrigin = readTrustedStudioOrigin(process.env);
    if (deviceKeys) deviceEnrollment = createDeviceEnrollment({ machineId: machine.id, keys: deviceKeys,
      store: createDeviceOrgPinStore({ home: configuration.happyHomeDir, machineId: machine.id, keys: deviceKeys }),
      marker: machineTypeMarker,
      ...(autoConfirmOrigin ? { autoConfirm: createSharedPcAutoConfirm({ marker: machineTypeMarker, machineId: machine.id,
        token: () => credentials.token, studioOrigin: autoConfirmOrigin, log: (message, details) => logger.debug(message, details) }) } : {}) });
    if (deviceKeys && deviceEnrollment) {
      const enrollment = deviceEnrollment;
      browserNativeDeviceSigner = createBrowserNativeDeviceProof({ keys: deviceKeys, pin: companyId => enrollment.orgPin(companyId) });
    }
    if (process.platform === 'win32') stageChatAttachmentLaunch = stageOnOwnPc(chatAttachmentLaunches, machineTypeMarker.read);
    const apiMachine = contextWorkspace
      ? api.machineSyncClient(machine, deviceKeys, deviceEnrollment ?? undefined, initialDaemonState,
        createFilesystemWriteAdmission({ home: configuration.happyHomeDir }), admitSubprocess, reserveLegacyDispatch)
      : api.machineSyncClient(machine, deviceKeys, deviceEnrollment ?? undefined, initialDaemonState);
    if (standaloneWindows) apiMachine.setWindowsStandaloneTrial();
    automationDeliveryRecord = (runId, code) => {
      void apiMachine.serverAutomationTransport().recordDelivery?.({ runId, code })
        .then((answer) => { if (!answer.ok) logger.debug(`[DAEMON RUN] [automation-delivery] run=${runId} refusal not recorded: ${answer.error}`) })
    };
    if (!managedRuntimeActive && machine.encryptionVariant === 'dataKey') {
      agentBrowserPhoneRelay = createAgentBrowserPhoneRelay({
        machineId: machine.id,
        machineKey: machine.encryptionKey,
        rpcCall: (payload) => apiMachine.callUserRpc(payload, PHONE_RELAY_TIMEOUT_MS + 5_000),
      });
      // The Desktop reads the request from this machine's key-encrypted state and answers on the customer lane.
      if (!standaloneWindows) {
        scodeDesktopRelay = createScodeDesktopRelay({
          updateDaemonState: (handler) => apiMachine.updateDaemonState(handler),
          log: (message) => logger.debug(message),
        });
      }
    }
    startDifficultyRoutingMetadataPoll({
      apiMachine,
      host: difficultyRoutingHost,
      baseMetadata: difficultyRoutingMachineMetadata,
    });
    // A capability refresh over metadata this key could not open drops host/platform/homeDir, and an existing
    // machine never republishes its first registration: restore the missing identity fields. A managed runtime's
    // identity is registered by its parent (web-ui cloudMachineBootstrapCaller), so it is left as the parent wrote it.
    if (!managedRuntimeActive && machineIdentityMetadataUpdate(machine.metadata, difficultyRoutingMachineMetadata)) {
      void apiMachine.updateMachineMetadata((metadata) => machineIdentityMetadataUpdate(metadata, difficultyRoutingMachineMetadata) ?? metadata!)
        .catch((error) => logger.debug('[DAEMON RUN] machine identity metadata not restored', error));
    }
    // An existing machine keeps the metadata it first registered with: publish the agent browser capability
    // (Studio sends session-user attestations only to machines that report it).
    if (agentBrowserMetadataUpdate(machine.metadata, agentBrowserMachineCapability())) {
      void apiMachine.updateMachineMetadata((metadata) => agentBrowserMetadataUpdate(metadata, agentBrowserMachineCapability()) ?? metadata!)
        .catch((error) => logger.debug('[DAEMON RUN] agent browser capability not published', error));
    }
    // A personal runtime activated later (Desktop installed it after sign-in) is published then.
    publishAgentBrowserCapability = () => {
      void apiMachine.updateMachineMetadata((metadata) => agentBrowserMetadataUpdate(metadata, agentBrowserMachineCapability()) ?? metadata!)
        .catch((error) => logger.debug('[DAEMON RUN] agent browser capability not published', error));
    };
    // Same for the tool policy capability (aplus-dev-studio specs/agent-tool-policy): Desktop must not
    // claim enforcement the daemon is not doing, nor miss enforcement it is.
    if (toolPolicyMetadataUpdate(machine.metadata, toolPolicyMachineCapability(process.env))) {
      void apiMachine.updateMachineMetadata((metadata) => toolPolicyMetadataUpdate(metadata, toolPolicyMachineCapability(process.env)) ?? metadata!)
        .catch((error) => logger.debug('[DAEMON RUN] tool policy capability not published', error));
    }
    // And for organization requirements (codexcli-org-requirements R24).
    if (orgRequirementsMetadataUpdate(machine.metadata, orgRequirementsMachineCapability(process.env))) {
      void apiMachine.updateMachineMetadata((metadata) => orgRequirementsMetadataUpdate(metadata, orgRequirementsMachineCapability(process.env)) ?? metadata!)
        .catch((error) => logger.debug('[DAEMON RUN] organization requirements capability not published', error));
    }
    /** Set only for a managed runtime; the beat below keeps it current. */
    let managedCredentialState: {
      stateDir: string;
      machineId: string;
      current: { token: string; expiresAt: number };
    } | null = managedCredential?.ok && managedIdentity.status === 'active'
      ? {
        stateDir: managedIdentity.identity.stateDir,
        machineId: managedCredential.credential.machineId,
        current: {
          token: managedCredential.credential.token,
          expiresAt: managedCredential.credential.expiresAt,
        },
      }
      : null;
    let managedLeaseWatchdog: ReturnType<typeof setInterval> | null = null;
    /** Drains every in-flight managed operation; set once the handlers exist. */
    let managedDrainLeaseWork: (() => Promise<void>) | null = null;
    /** Refuses new managed RPC entries; set once the handlers exist. */
    let managedCloseEntries: (() => void) | null = null;

    /**
     * Shared by both exits — normal shutdown and the self-update replacement.
     *
     * The ordering lives in `managedTeardown.ts` so the daemon and its tests
     * exercise the same function rather than two descriptions of it.
     */
    const teardownManagedRuntime = async (): Promise<void> => runManagedTeardown({
      active: managedIdentity.status === 'active',
      stopWatchdog: () => {
        if (managedLeaseWatchdog) {
          clearInterval(managedLeaseWatchdog);
          managedLeaseWatchdog = null;
        }
      },
      closeEntries: () => managedCloseEntries?.(),
      drain: async () => { await managedDrainLeaseWork?.(); },
      // Only after the drain: work already inside must be able to record what
      // it did, or a launch that succeeded is left looking unfinished.
      closeWrites: () => { managedWriterLockHeld = false; },
      releaseLock: async () => {
        if (!releaseManagedWriterLock) return;
        const release = releaseManagedWriterLock;
        releaseManagedWriterLock = null;
        await release();
      },
      backendWired: managedFencingBackend !== null,
      logDebug: (message) => logger.debug(message),
    });

    // The managed dispatch surface. Identity and the writer lock were settled
    // during early bootstrap; this only builds what needs `spawnSession`.
    if (managedIdentity.status === 'active') {
      const identity = managedIdentity.identity;
      /*
       * The layout is read **before** the store is opened, under the writer lock
       * this startup already holds (acquired during early bootstrap). A runtime
       * whose receipts or lease are still in the state root is refused rather
       * than migrated: several renames cannot promise "nothing moved" when one
       * fails, and an empty leaf beside a populated old layout would restart
       * receipt de-duplication and read epoch 0 / seq 0 — re-admitting spent
       * requests and accepting superseded leases. Nothing here moves, rewrites
       * or re-owns a byte.
       */
      const layout = inspectManagedDaemonStateLayout(identity.stateDir);
      if (!layout.usable) {
        throw new Error(`managed daemon state layout refused: ${layout.reason} (${layout.detail})`);
      }
      const store = createManagedReceiptStore(managedDaemonStateDir(identity.stateDir), {
        assertHeld: (action) => {
          if (!managedWriterLockHeld) {
            throw new Error(`managed writer lock not held; refusing ${action}`);
          }
        },
      });
      /*
       * Captured so the checkpoint hand-off keeps the backend the guard
       * tested. The variable is settled during boot, but a closure that reads
       * it later would be answering with whatever it holds then, and this one
       * decides whether a parent-issued credential reaches the inbox at all.
       */
      const checkpointTargetBackend = managedFencingBackend;
      /*
       * Where personal Claude/Codex logins live on this runtime (R23).
       *
       * The provider uid comes from the marker, not from a request: the login
       * has to be readable by the uid that will run the agent, and by nothing
       * else on the machine. Built here because this is the only place that
       * holds both the verified identity and the RPC surface.
       */
      const managedAiAuthStore = createManagedAiAuthStore({
        provider: identity.isolation.provider,
        now: Date.now,
      });
      const managedHandlers = createManagedRpcHandlers({
        identity,
        store,
        aiAuth: managedAiAuthStore,
        /*
         * The managed path does **not** reuse `spawnSession`. That is the
         * ordinary daemon spawn — a detached `happy` child in the daemon's own
         * environment, with no broker, no provider plan and no separate
         * executor uid. It goes through the supervisor's two-phase launch
         * instead, and refuses when there is no supervisor to go through.
         *
         * The session already exists: the envelope carries the id the parent
         * created along with that session's own initial prompt, so nothing
         * here creates a session or delivers a prompt.
         */
        spawn: async (_request, context) => {
          logger.debug(
            `[managed] launching run=${context.runId} attempt=${context.attemptId} epoch=${context.epoch}`,
          );
          api.provisionManagedUsageRecovery({ sessionId: context.envelope.bootstrap.sessionId,
            key: decodeBase64(context.envelope.bootstrap.rawKeyBase64), serverOrigin: context.envelope.bootstrap.serverOrigin });
          return launchManagedSpawn({
            backend: managedFencingBackend,
            context,
            /*
             * The child runs as a different uid and cannot read this daemon's
             * state file to find the port, so the address travels with the
             * launch credential instead. Loopback only.
             */
            reportBaseUrl: `http://127.0.0.1:${managedControlPort()}`,
            // Between the phases: the child is parked and has a pid, and has
            // not exec'd yet.
            register: ({ pid, sessionId, launchId, secret, encryption }) => {
              /*
               * Registered before the release, with the session the parent
               * created. Letting the first report choose the session would let
               * a child holding this launch's capability nail down another
               * Run's session as its own.
               */
              managedLaunchRegistry.register({
                launchId,
                scope: {
                  operationKey: context.operationKey,
                  runId: context.runId,
                  attemptId: context.attemptId,
                  epoch: context.epoch,
                  workspaceId: context.workspaceId,
                  projectId: context.projectId,
                },
                sessionId,
                hostPids: [pid],
                // From the envelope, not from whatever the first report says.
                encryption,
                /*
                 * Tied to this generation's write lease, not to a window of my
                 * own choosing. A fixed window cuts every activity report after
                 * it — the session is alive and the daemon stops seeing it — and
                 * an open-ended one outlives the right to write. The lease is
                 * the authority, so the report authority follows it.
                 */
                expiresAt: managedReportExpiryFor(context.leaseExpiresMonotonic),
                secret,
              });
              managedReportAuthority.grant({ key: context, pid, launchId });
              const trackedSession: TrackedSession = {
                startedBy: 'daemon',
                directory: context.envelope.directory,
                happySessionId: sessionId,
                pid,
              };
              pidToTrackedSession.set(pid, trackedSession);
              sessionStartTimes.set(pid, Date.now());
              managedGenerationForPid.set(pid, {
                runId: context.runId, attemptId: context.attemptId, epoch: context.epoch,
              });
              persistTrackedSessions();
            },
            unregister: ({ pid }) => {
              // The launch never happened; its report authority goes with it.
              managedReportAuthority.revoke(context);
              pidToTrackedSession.delete(pid);
              sessionStartTimes.delete(pid);
              managedGenerationForPid.delete(pid);
              persistTrackedSessions();
            },
            /*
             * The same webhook wait the ordinary spawn path uses: the child
             * POSTs `/session-started` with its pid and the daemon resolves
             * the awaiter. Reporting success before that would report a run
             * for a child that may never have got past `execve`.
             */
            waitForChildReady: async (pid) => {
              const result = await waitForSessionWebhook({ pid, pidToAwaiter, label: '(managed)', logger });
              if (result.type === 'success' && result.sessionId) {
                return { ready: true, sessionId: result.sessionId };
              }
              // The child's message is not carried back: it is the daemon's
              // own text, but the managed caller gets codes only.
              return { ready: false, detail: 'session-webhook-unconfirmed' };
            },
          });
        },
        // The daemon asks; the supervisor decides and proves. Absent when the
        // boot path bound none, and every path that needs a proof then refuses.
        ...(managedFencingBackend ? { fencingBackend: managedReportRevokingBackend(managedFencingBackend) } : {}),
        /*
         * Parent → daemon → supervisor → the checkpoint session's inbox. The
         * daemon holds the RPC but not the drain: the inbox lives beside the
         * tool session in the supervisor process, so the target crosses the
         * process boundary as bytes and the far side's answer is passed back
         * unfolded — a refusal there must not read here as an acceptance.
         *
         * Absent when no supervisor is wired, which `managed:checkpoint`
         * reports as `capability-unavailable` rather than accepting a target
         * that has nowhere to go.
         */
        ...(checkpointTargetBackend ? {
          acceptCheckpointTarget: (target: Record<string, unknown>, dispatchToken: string) =>
            checkpointTargetBackend.pushCheckpointTarget(target, dispatchToken),
        } : {}),
        /*
         * A generation's report authority lives exactly as long as its right to
         * write. Without this the registry entry lapses at the first lease and
         * every activity report after it is refused — the session is alive and
         * the daemon stops seeing it.
         *
         * A runtime lease names no run and widens the window for every
         * generation, so it renews all of them.
         */
        onLeaseRenewed: async ({
          runId, attemptId, epoch, leaseExpiresMonotonic, renewalSeq, grant,
        }) => {
          /*
           * And every generation's own deadline, which is a different clock.
           *
           * The supervisor arms a watchdog per generation at launch, from the
           * lease that was live then, and the only thing that moves it is the
           * IPC `renew`. Renewing here moved the report authority and nothing
           * else, so that watchdog still fired at the spawn-time deadline and
           * killed a generation whose right to write had been extended —
           * measured to `launch + leaseMs` within 9ms.
           *
           * **Runtime-scoped grants are the ones that matter.** The parent only
           * ever sends `managed:runtime-lease`; nothing in the product sends
           * the run-scoped `managed:lease`. A re-arm that required a `runId`
           * therefore never ran outside a harness, which is exactly how this
           * looked fixed while the product still killed every generation at
           * its spawn deadline. A runtime lease names no run because it widens
           * the window for **all** of them, so all of them are re-armed.
           *
           * A checkpoint is the worst place for the kill to land: `cgroup.kill`
           * arrives as the exit the quiescence gate was waiting for, and the
           * proof is destroyed by the runtime enforcing a lease that is no
           * longer the current one.
           */
          /*
           * One call. What it decides — relay the parent's statement before any
           * generation is re-armed, and treat a refusal at either step as an
           * enforcement refusal — lives in `managedGenerationRearm.ts` where a
           * test can reach it without booting a daemon.
           *
           * On a null backend: a successful managed boot writes the launcher
           * binding before READY (`managedRuntimeBoot.ts:623-652`,
           * `src/main.ts:139-160`, `docker/managed-runtime/entrypoint:95-141`)
           * and the daemon reads it into a client at `run.ts:582-595`; without
           * it the daemon still starts but `isolation.verified` is false
           * (`:656`) and the spawn backend is unavailable. So a null backend is
           * a degraded or refused state rather than a supported ready path.
           * A non-null one is not proof of a live listener either — the F2
           * hello that would is still pending.
           */
          return enforceLeaseRenewal({
            grant,
            lease: { epoch, runId, attemptId, renewalSeq, leaseExpiresMonotonic },
            backend: managedFencingBackend,
            liveGenerations: () => [...managedGenerationForPid.values()],
            onRefused: (code: string) => logger.debug(`[managed] lease renewal refused ${code}`),
          });
        },
        /*
         * Report capability follows the lease, and only once the lease is on
         * disk.
         *
         * It used to be published at the top of `onLeaseRenewed`, before the
         * enforcement answer and before the write: a refused renewal still
         * widened this runtime's right to report, and a failed write left that
         * right extended past a lease this runtime never recorded — `Astra`
         * reproduced the second as `isLeaseValid()` true past the old deadline
         * after a `disk-full` throw.
         *
         * This hook runs after `store.writeLease`, so both are closed: nothing
         * is published for a refusal, and nothing is published for a lease that
         * did not persist.
         */
        onLeaseCommitted: ({ runId, attemptId, epoch, leaseExpiresMonotonic }) => {
          const expiresAt = managedReportExpiryFor(leaseExpiresMonotonic);
          const scope = runId !== undefined && attemptId !== undefined
            ? { runId, attemptId, epoch }
            : { epoch };
          for (const launchId of managedReportAuthority.launchIdsFor(scope)) {
            managedLaunchRegistry.renew({ launchId, expiresAt });
          }
        },
        /*
         * The common termination path: stop RPC, promotion fence and lease
         * expiry all reach it, and it runs **before** the backend is asked, so
         * a report already in flight cannot land after the child is gone and
         * re-register state for a generation that no longer exists.
         */
        onGenerationTerminated: (key) => { managedReportAuthority.revoke(key); },
        isPidAlive,
        now: Date.now,
        // The same clock the supervisor enforces against; see
        // `managedMonotonicNow`.
        monotonicNow: managedMonotonicNow,
        // What this runtime can say about itself, read fresh on every status
        // request rather than captured once: a volume can be lost and an
        // isolation backend can stop answering, and a cached "ready" would
        // outlive both.
        runtimeFacts: () => managedRuntimeFacts(),
        /*
         * Takes a renewed bearer for the Machine this runtime already is.
         *
         * The judging belongs to the credential module: it carries the machine
         * key, the account key and the origin forward from the stored record
         * and refuses anything that is not this Machine, this origin, and
         * strictly later. This wiring supplies only where the file lives and
         * which Machine the **marker** says this is — never the request.
         *
         * On success the live socket takes it up too. `replaceToken` re-auths
         * by dropping the connection so the reconnect presents the new bearer:
         * the server revalidates the grant on every event against the token the
         * handshake carried, and refuses the superseded one once its renewal
         * grace ends. Writing the file alone would leave a runtime that looks
         * connected while everything it asks for fails.
         *
         * Only after the write. A socket re-authed with a bearer that was then
         * refused for the disk would be presenting a credential this runtime
         * does not have.
         *
         * And only after the **answer has left**. This runs inside the
         * `managed:credential` RPC; dropping the socket here drops the
         * response with it, and the parent — told nothing — pushes again
         * (seen on the first dev renewal: `io client disconnect` between the
         * handler returning and its response being sent). The grace the
         * server keeps for the superseded generation is what makes a moment's
         * delay safe.
         */
        replaceCredential: async (replacement) => {
          const outcome = await replaceManagedDaemonCredential({
            stateDir: identity.stateDir,
            expectedMachineId: identity.happyMachineId,
            replacement,
            now: Date.now(),
            deps: defaultProvisioningDeps,
          });
          if (outcome.ok) {
            setTimeout(() => apiMachine.replaceToken(replacement.token), 500).unref();
          }
          return outcome;
        },
      });
      // Installed before setRPCHandlers so the allowlist sweeps the handlers
      // the constructor already registered and intercepts the rest.
      apiMachine.setManagedRuntime(managedHandlers);
      managedDrainLeaseWork = () => managedHandlers.drainLeaseWork();
      managedNoteSessionRuntime = (sessionId, pid, report) => managedHandlers.noteSessionRuntime(sessionId, pid, report);
      managedNoteChildExited = (pid) => managedHandlers.noteChildExited(pid);
      managedCloseEntries = () => {
        managedHandlers.closeEntries();
        // A pending login is a child process and a verifier held in memory.
        // Neither survives this daemon, so both end with it rather than being
        // left for a supervisor to find.
        managedAiAuthStore.close();
      };
      // The handler serializes expiry against renewal and promotion, so the
      // interval only has to avoid piling work onto that queue: a tick is
      // skipped while the previous one is still outstanding.
      let watchdogBusy = false;
      managedLeaseWatchdog = setInterval(() => {
        if (watchdogBusy) return;
        watchdogBusy = true;
        void managedHandlers.runLeaseMaintenance().then((outcome) => {
          // Keyed on `actionRequired` alone: a refused stop under a *valid*
          // lease is exactly the case an `expired &&` condition would hide.
          if (outcome.actionRequired) {
            logger.debug(
              `[managed] action required (expired=${outcome.expired}); `
              + `${outcome.live.length} handed over, ${outcome.unstoppable.length} not accepted, `
              + `${outcome.pendingStopsRetried} stop(s) retried, storeUnreadable=${outcome.storeUnreadable}`,
            );
          }
        }).catch((error) => {
          logger.debug(`[managed] lease watchdog failed: ${(error as Error).message}`);
        }).finally(() => {
          watchdogBusy = false;
        });
      }, 5_000);
      managedLeaseWatchdog.unref();
    }
    const claudeSwapSupervisor = createClaudeSwapSupervisor(
      join(configuration.happyHomeDir, 'claude-swap-supervisor.json'),
    );
    stopClaudeSwapSupervisor = () => claudeSwapSupervisor.shutdown();
    if (!standaloneWindows) await claudeSwapSupervisor.restore();
    // Setup-token session binding is verifiable only against the daemon's own trusted Studio origin.
    const trustedStudioOrigin = readTrustedStudioOrigin(process.env);
    const aiCredentialRuntime = createNodeAiCredentialRuntime(claudeSwapSupervisor, process.env, os.homedir(), {
      machineId,
      machineSetupTokenStart: async binding => { await (await machineRuntimeFor(binding.companyId)).recordProviderStart(binding); },
      machineSetupTokenAuthority: async binding => { await (await machineRuntimeFor(binding.companyId)).validateAuthority(binding); },
      setupTokenBinding: trustedStudioOrigin ? createSetupTokenBindingVerifier({ origin: trustedStudioOrigin, machineId }) : undefined,
      // Saycode specs/setup-token-switch-usage-check — a shared PC asks Studio which of its accounts to use (bound below).
      // Without a trusted Studio there is no one to ask, so a launch reads the slot roster only once.
      sharedChoose: trustedStudioOrigin ? async input => setupTokenAccountSwitch ? setupTokenAccountSwitch.sharedChoose(input) : undefined : undefined,
      // A group sync never removes the organization account a live session runs on; it waits for a later sync.
      setupTokenAccountsInUse: () => getCurrentChildren().flatMap(session => {
        // A corrupt record cannot be resumed anyway, so it holds no slot back.
        try { const bound = readSetupTokenResumeSelection(session.agentEnvironment); return bound ? [bound.binding.managedAccountId] : []; } catch { return []; }
      }),
    });
    if (process.platform === 'win32' && trustedStudioOrigin) void aiCredentialRuntime.warmWindowsCapabilities();
    const personalProbeTimer = setInterval(() => {
      void aiCredentialRuntime.personalSchedulerTick({
        online: apiMachine.getConnectionHealth().connected,
        inUse: !managedRuntimeActive && hasActiveClaudeUse(getCurrentChildren(), Date.now(), isPidAlive),
      }).catch(() => undefined);
    }, 5_000);
    personalProbeTimer.unref();
    // Saycode specs/setup-token-switch-usage-check Phase 5 — this machine collects the accounts its collector policies
    // name while it is online, with no Desktop open. Studio decides which are due.
    const collectorSchedule = createCollectorSchedule({ studioOrigin: trustedStudioOrigin, machineId, bearer: () => credentials.token, fetch,
      measure: aiCredentialRuntime.measureWithPermit });
    const collectorScheduleTimer = setInterval(() => {
      if (apiMachine.getConnectionHealth().connected) void collectorSchedule.tick();
    }, 60_000);
    collectorScheduleTimer.unref();
    const stopPersonalProbes = () => { clearInterval(personalProbeTimer); clearInterval(collectorScheduleTimer); aiCredentialRuntime.stopPersonalScheduler(); };
    stopClaudeSwapSupervisor = () => { stopPersonalProbes(); claudeSwapSupervisor.shutdown(); };

    resolveManagedAiCredentialEnvironment = (agent, selection, recorded) => selection?.kind === 'personal-endpoint' ? Promise.reject(Error('PERSONAL_ENDPOINT_WORKSPACE_REQUIRED')) : aiCredentialRuntime.sessionEnvironment(agent, selection, recorded);
    sharedMachineScope = aiCredentialRuntime.sharedMachineSetupTokenScope;
    // aplus specs/shared-machine-server-signing Phase 3c — Studio, its rotation key and the company come from the trusted
    // origin and the shared scope; the environment can only force new issuance off.
    const rotationKeys = deviceKeys, rotationEnrollment = deviceEnrollment;
    if (rotationKeys && rotationEnrollment) machineRotation = createMachineRotationResolver<MachineSetupTokenRuntime>({
      env: process.env, machineId, happyOrigin: new URL(configuration.serverUrl).origin, studioOrigin: trustedStudioOrigin,
      bearer: () => credentials.token,
      createRuntime: config => createMachineSetupTokenRuntime({
        ...(executionBinding ? { workMachine: { accountId: executionBinding.accountId } } : {}),
        allowInitialIssue: () => machineRotation?.newIssuesAllowed() ?? false,
        protocol: createMachineSetupTokenProtocol({ config, keys: rotationKeys, pin: companyId => rotationEnrollment.orgPin(companyId), bearer: () => credentials.token }),
        journal: createMachineSetupTokenJournal(configuration.happyHomeDir),
        savePrepared: persistPreparedMachineLaunch, loadPrepared: recoverPreparedMachineLaunch,
        discoverSession: async (state, snapshot, executionProof) => {
          if (executionBinding) {
            if (snapshot.userHomeDir) throw new MachineRotationError('WORK_MACHINE_STAGED_HOME');
            return discoverWorkMachineSetupTokenSession({ happyOrigin: config.happyOrigin, state, executionProof, machineBearer: credentials.token });
          }
          const ownerCredentials = snapshot.userHomeDir ? parseCredentials(JSON.parse(await fs.readFile(join(snapshot.userHomeDir, 'access.key'), 'utf8'))) : credentials;
          if (!ownerCredentials) throw new MachineRotationError('FORBIDDEN');
          return discoverMachineSetupTokenSession({ happyOrigin: config.happyOrigin, state, executionProof, ownerBearer: ownerCredentials.token, machineBearer: credentials.token });
        },
        sessionEnvironment: aiCredentialRuntime.sessionEnvironment, persist: persistAttachmentCredentialBinding, recoverPersistence: recoverAttachmentCredentialBinding,
        findSession: id => getCurrentChildren().find(session => session.happySessionId === id),
      }),
    });
    try {
      // Launches a previous daemon left mid-issue for this machine's shared company.
      const scope = await sharedMachineScope();
      const runtime = scope ? await machineRotation?.runtime(scope) : null;
      if (runtime) for (const recovered of await runtime.recoverLaunches()) sessionIdToFinishedSession.set(recovered.happySessionId!, recovered);
    } catch (error) { logger.warn(`[machine-rotation] startup recovery failed: ${error instanceof Error ? error.message : 'unknown'}`); }
    // Saycode specs/claude-setup-token-account-selection — a bound session moves off a used-up account.
    const setupTokenCapacityFence = createSetupTokenCapacityFence({ directory: configuration.happyHomeDir, machineId,
      proveIdle: async () => getCurrentChildren().length === 0 && await proveCapacityProcessesStopped() });
    setupTokenAccountSwitch = createSetupTokenAccountSwitch({
      capacityFenced: setupTokenCapacityFence.fenced,
      findSession: (sessionId) => getCurrentChildren().find(session => session.happySessionId === sessionId) ?? resumingSetupTokenSessions.get(sessionId),
      studioOrigin: trustedStudioOrigin,
      machineId,
      bearer: () => credentials.token,
      fetch,
      // Passed as is: catching a session up resumes its recorded binding, the runtime's third argument.
      sessionEnvironment: aiCredentialRuntime.sessionEnvironment,
      disabledSetupTokenAccounts: async () => (await aiCredentialRuntime.setupTokenAccounts())
        .filter(account => account.disabled).map(account => account.managedAccountId),
      // Saycode specs/usage-org-account-current-chat — a move to the member's choice excludes every other account held here.
      setupTokenAccountIds: async () => (await aiCredentialRuntime.setupTokenAccounts())
        .map(account => account.managedAccountId),
      recordAgentEnvironment: persistAttachmentCredentialBinding,
      // Saycode specs/setup-token-switch-usage-check — check a candidate nobody measured recently before moving onto it.
      measure: aiCredentialRuntime.measureWithPermit,
      machineRuntime: (companyId) => machineRotation?.runtime(companyId) ?? null,
      // Saycode specs/shared-pc-session-account-continuation — an unbound shared-PC session moves within this PC's assignment.
      sharedMachine: {
        reportUsage: aiCredentialRuntime.sharedMachineUsage, rebind: aiCredentialRuntime.sharedMachineRebind,
        environment: aiCredentialRuntime.sharedMachineAccountEnvironment,
        moved: (session) => { chatAttachmentExecutions.revoke(session); persistTrackedSessions(); },
        startProof: aiCredentialRuntime.sharedMachineStartProof,
        startBudgetMove: aiCredentialRuntime.sharedMachineStartBudgetMove,
      },
      // Saycode specs/org-revoked-personal-continuation — a revoked account's session goes on as a new conversation here would.
      unassigned: { environment: aiCredentialRuntime.unassignedSessionEnvironment, left: managedAccountId => aiCredentialRuntime.releaseSetupTokenAccounts([managedAccountId]) },
    });
    launchManagedAiCredentialSession = aiCredentialRuntime.launchSession;
    releaseSetupTokenAccounts = (managedAccountIds) => {
      void aiCredentialRuntime.releaseSetupTokenAccounts(managedAccountIds).catch((error: unknown) => {
        // Codes only; the next group sync retries the removal.
        const kind = (error as { kind?: unknown } | null)?.kind;
        logger.debug(`[DAEMON RUN] Deferred setup-token slot removal failed: ${typeof kind === 'string' ? kind : 'unknown'}`);
      });
    };
    let activeServerAutomationLeaseCount = 0;
    if (!standaloneWindows && shouldRunScriptAutomations({
        managedRuntimeActive: managedIdentity.status === 'active',
        enabled: process.env.HAPPY_SCRIPT_AUTOMATIONS_ENABLED,
    })) {
      const request = async (method: string, path: string, body?: unknown, signal?: AbortSignal,
        baseUrl = configuration.serverUrl): Promise<unknown> => {
        try {
          const response = await axios.request({ method, url: new URL(path, baseUrl).href,
            headers: { Authorization: `Bearer ${credentials.token}` }, data: body, timeout: 10000, signal,
            maxContentLength: 16 * 1024 * 1024, maxBodyLength: 12 * 1024 * 1024, proxy: false });
          return response.data;
        } catch (error) {
          if (axios.isAxiosError(error) && error.response) {
            const code = error.response.data?.error;
            throw new ScriptRequestError(error.response.status, typeof code === 'string' && /^[A-Z0-9_]{1,100}$/.test(code) ? code : 'SCRIPT_REQUEST_FAILED');
          }
          throw error;
        }
      };
      // Shared by one preflight and the worker created after the first successful one.
      let runtime: { image: string; accountId: string; ownerId: string; directory: string; temporaryRoot: string; studioOrigin: string } | null = null;
      scriptRuntime = createScriptRuntimeSupervisor({
        preflight: async (signal) => {
          const resolved = resolveScriptRuntimeImage(process.env);
          if (!resolved.ok) throw new Error('IMMUTABLE_IMAGE_REQUIRED');
          const studioConfigUrl = process.env.HAPPY_APLUS_MCP_CONFIG_URL;
          if (!studioConfigUrl) throw new Error('SCRIPT_STUDIO_AUTHORIZATION_REQUIRED');
          const studioUrl = new URL(studioConfigUrl);
          if (studioUrl.protocol !== 'https:' && !(studioUrl.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(studioUrl.hostname))) throw new Error('SCRIPT_STUDIO_HTTPS_REQUIRED');
          const accountId = await scriptAutomationAccountId({
            workMachineAccountId: executionBinding?.accountId ?? null,
            readProfile: () => request('GET', '/v1/account/profile', undefined, signal),
          });
          const ownerId = createHash('sha256').update(JSON.stringify([configuration.serverUrl, accountId, machineId])).digest('hex');
          const directory = join(configuration.happyHomeDir, 'script-automations', ownerId);
          const temporaryRoot = join(directory, 'work');
          await prepareManagedScriptRuntime({ ownerId, directory: temporaryRoot, image: resolved.image }, signal);
          await request('GET', `/v1/machines/${encodeURIComponent(machineId)}/script-automations`, undefined, signal);
          runtime = { image: resolved.image, accountId, ownerId, directory, temporaryRoot, studioOrigin: studioUrl.origin };
          return resolved;
        },
        createWorker: async (signal) => {
          const ready = runtime;
          if (!ready) throw new Error('SCRIPT_RUNTIME_PREFLIGHT_FAILED');
          const { image, accountId, ownerId, directory, temporaryRoot, studioOrigin } = ready;
          const authorize = async (runId: string, claimToken: string, secretRefs?: { [name: string]: string }) => {
            const response = await request('POST', '/api/automation/script-execution', { machineId, runId, claimToken,
              ...(secretRefs ? { secretRefs } : {}) }, undefined, studioOrigin);
            return z.object({ executionProof: z.string().min(1), secrets: z.record(z.string(), z.string()),
              approvedPrivateOrigins: z.array(z.string()) }).parse(response);
          };
          const worker = createScriptAutomationWorker({ machineId, accountId,
            machineSecretKey: machineAutomationKey.secretKey, trust: payloadTrust,
            onUnauthenticated: (what) => recordUnauthenticated(what),
            image, directory: join(directory, 'outbox'), request,
            recoverContainers: (signal) => recoverManagedScriptContainers({ ownerId, directory: temporaryRoot }, signal),
            execute: (input) => runManagedScript({ ...input, ownerId, temporaryRoot }),
            authorizeStart: async (_record, runId, token) => (await authorize(runId, token)).executionProof,
            resolveSecrets: async (_record, refs, runId, token) => {
              const { secrets, approvedPrivateOrigins } = await authorize(runId, token, refs);
              return { secrets, approvedPrivateOrigins };
            },
            log: (message) => logger.debug(`[script-automations] ${message}`) });
          await worker.recover(signal);
          return worker;
        },
        probe: probeManagedScriptEngine,
        publish: (readiness, version) => apiMachine.updateScriptRuntime(readiness, version),
        now: () => Date.now(),
        log: (message) => logger.debug(`[script-automations] ${message}`),
      });
    } else if (!standaloneWindows) {
      apiMachine.updateScriptRuntime(scriptRuntimeReadiness({
        state: 'disabled',
        code: managedIdentity.status === 'active' ? 'MANAGED_RUNTIME' : 'DISABLED',
        now: Date.now(),
      }), AUTOMATION_PROTOCOL_VERSION);
    }
    const scriptAutomationTickRunner = createAutomationTickRunner({
      runTick: async () => { await scriptRuntime?.tick(); },
      logDebug: (message) => logger.debug(`[script-automations] ${message}`),
    });
    apiMachine.setAuthenticatedEnvelopeSender(payloadTrust.customerPublicKey, { required: payloadTrust.mode === 'strict' });
    apiMachine.setAutomationKey(machineAutomationKey, (keyVersion) => {
      machineAutomationKey = updateMachineAutomationKeyRegistration(
        configuration.automationKeyFile,
        machineAutomationKey,
        keyVersion,
      );
    });
    /*
     * The lesson host. The studio origin is the daemon's own configured value
     * — the same one the MCP config uses — never anything from a request, and
     * the bearer is this daemon's account credential. Absent either, the
     * supervisor still answers, and it answers `disabled`.
     */
    /*
     * One verifier for routing, built from the studio key this daemon fetched.
     * Null until that key is available, and a null verifier refuses every
     * lesson request rather than routing it on an unverified body.
     */
    let lessonRouteVerifier: LessonGrantVerifier | null = null;
    const lessonStudioOrigin = (() => {
      const configured = process.env.HAPPY_APLUS_MCP_CONFIG_URL;
      if (!configured) return null;
      try { return new URL(configured).origin; } catch { return null; }
    })();
    if (lessonStudioOrigin && machineId) {
      const lessonPublicKey = await fetchLessonGrantPublicKey({
        studioBaseUrl: lessonStudioOrigin,
        token: credentials.token,
        machineId,
      });
      if (lessonPublicKey) {
        try {
          lessonRouteVerifier = createLessonGrantVerifier({
            publicKeyBase64: lessonPublicKey,
            machineId,
            audience: lessonGrantAudience(lessonStudioOrigin),
          });
        } catch (error) {
          logger.debug(`[lesson-host] routing key unusable: ${(error as Error).message}`);
        }
      }
    }
    const lessonHosts = createLessonHostSupervisor({
      /*
       * Routing reads the signed `workspaceDir` out of the envelope. The
       * daemon deliberately does *not* supply a directory of its own: the MCP
       * caller grant it consumes at spawn signs a project and a machine but
       * never a path, so deriving the workspace from a spawn would let a valid
       * grant for one project open another project's store.
       */
      routeVerifier: () => lessonRouteVerifier,
      loadRouteVerifier: async () => {
        if (!lessonStudioOrigin || !machineId) return null;
        const key = await fetchLessonGrantPublicKey({
          studioBaseUrl: lessonStudioOrigin, token: credentials.token, machineId,
        });
        if (!key) return null;
        lessonRouteVerifier = createLessonGrantVerifier({
          publicKeyBase64: key, machineId, audience: lessonGrantAudience(lessonStudioOrigin),
        });
        return lessonRouteVerifier;
      },
      // Lets a turn or a review open a project nobody has clicked into yet.
      // The studio still decides, and still signs the path.
      requestSnapshotGrant: (projectId) => (lessonStudioOrigin && machineId
        ? requestLessonSnapshotGrant({
          studioBaseUrl: lessonStudioOrigin, token: credentials.token, machineId, projectId,
        })
        : Promise.resolve(null)),
      machineId: () => machineId,
      studioBaseUrl: () => lessonStudioOrigin,
      studioToken: () => credentials.token,
      // The shared helper, so the daemon and every session name the same file.
      settingsPathFor: (projectId) => lessonSettingsPath(configuration.happyHomeDir, projectId),
      // The worker writes this from the provider process; the UI reads it here.
      reviewOutcomeFor: (projectId) => createLessonReviewOutcomeStore(
        lessonReviewOutcomePath(configuration.happyHomeDir, projectId),
      ).read(),
    });
    if (!standaloneWindows) await apiMachine.setLessonHosts(lessonHosts);
    apiMachine.setServerAutomationCache(serverAutomationCache, true);
    const contextTransportForRun = (run: AutomationContextLaunchRequest) => createAutomationContextTransport({ serverUrl: configuration.serverUrl,
      token: credentials.token, machineId, runId: run.runId, claimToken: run.claimToken,
      authorize: createAutomationContextAuthorizer({ studioOrigin: trustedStudioOrigin, token: credentials.token,
        machineId, runId: run.runId, claimToken: run.claimToken,
        ...(contextJournal && contextAccountId && deviceKeys && deviceEnrollment ? { authority: {
          journal: contextJournal, accountId: contextAccountId, happyOrigin: configuration.serverUrl,
          keys: deviceKeys, pin: companyId => deviceEnrollment!.orgPin(companyId),
        } } : {}) }) });
    // A protected daemon's device credential cannot read the account profile; its binding names the account.
    const contextAccountId = contextWorkspace && trustedStudioOrigin
      ? executionBinding?.accountId ?? await authenticatedAccountId(credentials.token) : null;
    const contextJournal = contextAccountId ? createAutomationContextLaunchJournal(configuration.happyHomeDir) : null;
    const contextReference = contextAccountId && contextJournal ? createAutomationContextReferenceReader({
      serverUrl: configuration.serverUrl, token: credentials.token, accountId: contextAccountId, machineId, journal: contextJournal,
      ...(credentials.encryption.type === 'legacy' ? { legacySecret: credentials.encryption.secret } : {}),
    }) : null;
    const contextHost = contextWorkspace && trustedStudioOrigin && contextAccountId && contextJournal && contextReference ? createAutomationContextHost({
      accountId: contextAccountId, machineId, happyOrigin: configuration.serverUrl,
      api, workspace: contextWorkspace, journal: contextJournal, resolvePreviousResult: contextReference.resolve,
      runtimeStore: serverAutomationRuntimeStore,
      discover: async sessionId => isAutomationSessionRunning(sessionId) ? 'running' : 'unconfirmed',
      heartbeat: run => apiMachine.serverAutomationTransport().heartbeat(run),
      log: message => logger.warn(message),
      transportForRun: async run => contextTransportForRun(run),
      reportExit: async (run, record) => { await contextTransportForRun(run).reportExit(record); },
      stopExecution: async ({ sessionId, directory }) => {
        if (!launchReadiness.isReady()) throw new Error('AUTOMATION_STOP_TARGET_UNCONFIRMED');
        const tracked = findTrackedSessionById(sessionId);
        const localDirectory = tracked?.happySessionMetadataFromLocalWebhook?.path ?? tracked?.directory;
        if (!tracked?.encryption || !localDirectory || await resolveAutomationDirectoryMatch(localDirectory, directory) !== true) {
          throw new Error('AUTOMATION_STOP_TARGET_UNCONFIRMED');
        }
        await stopSessionWithExitVerification(sessionId, { source: 'server-automation', reason: 'Automation execution cancellation requested' });
      },
      resolveContext: async run => {
        // Deferred work obtains a new principal/environment; persisted bearer grants and credentials are never reused.
        const common = { configUrl: `${trustedStudioOrigin}/api/me/mcp-config`, machineToken: credentials.token, machineId,
          runId: run.runId, claimToken: run.claimToken,
          ...(run.payload.executionQuestion ? { conversationSessionId: run.payload.conversation!.sessionId, conversationDirectory: run.payload.directory } : {}) };
        const authority = await fetchAutomationProjectEnvironment({ ...common,
          conversationSessionId: run.payload.conversation!.sessionId, conversationDirectory: run.payload.directory });
        if (!authority.ok) throw new Error(authority.unreachable ? 'AUTOMATION_STUDIO_ADMISSION_UNCONFIRMED' : 'AUTOMATION_CONTEXT_AUTHORITY_DENIED');
        const grant = await exchangeAutomationMcpCallerGrant(common);
        if (!grant.ok) throw new Error(grant.unreachable ? 'AUTOMATION_STUDIO_ADMISSION_UNCONFIRMED' : 'AUTOMATION_CONTEXT_AUTHORITY_DENIED');
        const context = grant.value;
        if (!context || context.connectorPolicy !== 'optional' || context.requiredConnectors.length) throw new Error('AUTOMATION_CONTEXT_POLICY_UNSUPPORTED');
        const preflight = await preflightAutomationConnectors({ ...common, context });
        if (!preflight.ok) logger.debug(`[automation-context] Deferred optional connectors unavailable run=${run.runId} code=${preflight.code}`);
        return { environmentVariables: authority.environmentVariables, mcpSpawnContext: context };
      },
      start: async (options, context, observeChild) => {
        contextOwnedChildren.set(options, observeChild);
        try { return await ownedStartGuard.start(options, () => spawnSessionAdmitted(options, context.mcpSpawnContext)); }
        finally { contextOwnedChildren.delete(options); }
      },
    }) : null;
    const questionWorker = contextHost && contextJournal && contextAccountId ? createAutomationQuestionWorker({
      // The current daemon credential: on a protected machine the wmx_ token, which renewals replace.
      home: configuration.happyHomeDir, serverUrl: configuration.serverUrl, token: () => credentials.token,
      accountId: contextAccountId, machineId, journal: contextJournal, host: contextHost, runtimeStore: serverAutomationRuntimeStore,
      transport: apiMachine.serverAutomationTransport(), log: message => logger.warn(message),
      decode: question => trustedServerAutomationPayload({ automationId: question.automationId, generation: question.generation,
        revision: question.revision, ...question.encrypted, paused: true, enabledAt: 0 }, {
        machineSecretKey: machineAutomationKey.secretKey, trust: payloadTrust, machineId,
        questionIdentity: { requestId: question.requestId, sourceRunId: question.sourceRunId },
        onUnauthenticated: () => recordUnauthenticated(`automation question ${question.requestId}`),
      }),
    }) : null;
    const initialContextAdmission = await prepareAutomationContextTick(contextHost, new AbortController().signal,
      message => logger.warn(message), questionWorker);
    apiMachine.setAutomationContextIsolationReady(initialContextAdmission.isolatedContextReady);
    let questionsReady = initialContextAdmission.isolatedContextReady;
    const scheduledServerAutomationTickRunner = createAutomationTickRunner({
      // Windows standalone: sessions launch through the verified Job owner, so scheduled
      // sessions run; script gates and GitHub triggers would spawn unfenced cmd/gh/git.
      runTick: async (signal) => {
        const contextAdmission = await prepareAutomationContextTick(contextHost, signal, message => logger.warn(message), questionWorker);
        if (signal.aborted) return;
        apiMachine.setAutomationContextIsolationReady(contextAdmission.isolatedContextReady);
        questionsReady = contextAdmission.isolatedContextReady;
        await runServerAutomationTick({
        ...contextAdmission,
        reserveLegacyDispatch,
        hostCommandsAllowed: !standaloneWindows,
        signal,
        delivery: automationDelivery,
        cache: serverAutomationCache,
        onSchedulesReady: rows => { void apiMachine.acknowledgeReadySchedules(rows); },
        runtimeStore: serverAutomationRuntimeStore,
        machineSecretKey: machineAutomationKey.secretKey,
        now: Date.now(),
        transport: apiMachine.serverAutomationTransport(),
        decryptPayload: (automation, machineSecretKey) => trustedServerAutomationPayload(automation, {
          machineSecretKey,
          trust: payloadTrust,
          machineId,
          onUnauthenticated: () => recordUnauthenticated(`automation ${automation.automationId}@${automation.revision}`),
        }),
        runScript: (input) => runAutomationScript({ ...input, allowedRoot: automationAllowedRoot, admitSubprocess }),
        queryGithubPullRequests: (input) => queryGithubPullRequests({
          ...input,
          configUrl: process.env.HAPPY_APLUS_MCP_CONFIG_URL,
          machineToken: credentials.token,
          machineId,
          allowedRoot: automationAllowedRoot,
        }),
        queryGithubPullRequestFiles: (input) => queryGithubPullRequestFiles({
          ...input,
          allowedRoot: automationAllowedRoot,
        }),
        queryGithubIssues: (input) => queryGithubIssues({
          ...input,
          configUrl: process.env.HAPPY_APLUS_MCP_CONFIG_URL,
          machineToken: credentials.token,
          machineId,
          allowedRoot: automationAllowedRoot,
        }),
        notifyGithubTrigger: ({ title, body, url }) => {
          // A protected daemon's device credential cannot read the account's push tokens.
          if (api.usesWorkMachineExecutionGrant()) {
            logger.debug('[GITHUB TRIGGER] push skipped: work machine device credential has no account push client');
            return;
          }
          api.push().sendToAllDevices(title, body, { kind: 'github-trigger', url });
        },
        resolveGithubIssueProgressMarkerIdentity: (input) => resolveGithubIssueProgressMarkerIdentity({
          ...input,
          allowedRoot: automationAllowedRoot,
        }),
        createGithubIssueProgressMarker: (input) => createGithubIssueProgressMarker({
          ...input,
          allowedRoot: automationAllowedRoot,
        }),
        removeGithubIssueProgressMarker: (input) => removeGithubIssueProgressMarker({
          ...input,
          allowedRoot: automationAllowedRoot,
        }),
        dispatchAgentTask: (input) => dispatchAutomationAgentTask({
          ...input,
          configUrl: process.env.HAPPY_APLUS_MCP_CONFIG_URL,
          machineToken: credentials.token,
          machineId,
        }),
        // Taken only after a successful spawn, so a restart drain closes lease acquisition through
        // the spawn gate (`daemon-restarting`) and paused runners; refusing here would orphan a
        // task that already started (aplus codexcli-daemon-restart-drain T8).
        maintainAgentTaskLease: (dispatch) => {
          activeServerAutomationLeaseCount += 1;
          maintainAutomationAgentTaskLease({
            dispatch,
            onStop: () => {
              activeServerAutomationLeaseCount = Math.max(0, activeServerAutomationLeaseCount - 1);
            },
          });
        },
        resolveProjectEnvironment: ({ runId, claimToken, conversationSessionId, conversationDirectory }) => fetchAutomationProjectEnvironment({
          configUrl: process.env.HAPPY_APLUS_MCP_CONFIG_URL,
          machineToken: credentials.token,
          machineId,
          runId,
          claimToken,
          conversationSessionId,
          conversationDirectory,
        }),
        resolveMcpSpawnContext: ({ runId, claimToken }) => exchangeAutomationMcpCallerGrant({
          configUrl: process.env.HAPPY_APLUS_MCP_CONFIG_URL,
          machineToken: credentials.token,
          machineId,
          runId,
          claimToken,
          logDebug: (message) => logger.debug(`[DAEMON RUN] [server-automation] ${message}`),
        }),
        preflightMcpConnectors: ({ runId, context }) => preflightAutomationConnectors({
          configUrl: process.env.HAPPY_APLUS_MCP_CONFIG_URL,
          machineToken: credentials.token,
          machineId,
          runId,
          context,
        }),
        linkSession: ({ runId, claimToken, sessionId }) => linkAutomationProjectSession({
          configUrl: process.env.HAPPY_APLUS_MCP_CONFIG_URL,
          machineToken: credentials.token,
          machineId,
          runId,
          claimToken,
          logDebug: (message) => logger.debug(`[DAEMON RUN] [server-automation] ${message}`),
          sessionId,
        }),
        deliverConversation: (input) => deliverAutomationConversation(input, {
          machineId,
          resolveSession: (sessionId) => {
            const tracked = findTrackedSessionById(sessionId);
            const directory = tracked?.happySessionMetadataFromLocalWebhook?.path ?? tracked?.directory;
            return tracked?.encryption && directory ? { directory, ...tracked.encryption } : null;
          },
          sameDirectory: async (left, right) => (await resolveAutomationDirectoryMatch(left, right)) === true,
          ensureRunning: async (sessionId, mcpSpawnContext) => (await resumeSession(
            sessionId,
            mcpSpawnContext ? { trustedMcpContext: mcpSpawnContext } : undefined,
          )).type === 'success',
          readSeq: async (sessionId) => {
            const tracked = findTrackedSessionById(sessionId);
            if (!tracked?.encryption) return null;
            const snapshot = await fetchServerSessionSnapshot(sessionId, tracked.encryption);
            return snapshot?.seq ?? null;
          },
          encryptUserMessage: (binding, message) => encodeBase64(encrypt(binding.encryptionKey, binding.encryptionVariant, message)),
          deliver: (request) => apiMachine.deliverAutomationConversation(request),
        }),
        resumeSession: resumeAutomationSession,
        cancelScheduledSession: async ({ sessionId, directory }) => {
          if (!launchReadiness.isReady()) return false;
          const tracked = findTrackedSessionById(sessionId);
          if (!tracked) return true;
          const localDirectory = tracked.happySessionMetadataFromLocalWebhook?.path ?? tracked.directory;
          if (!tracked.encryption || !localDirectory || await resolveAutomationDirectoryMatch(localDirectory, directory) !== true) return false;
          if (!isAutomationSessionRunning(sessionId)) return true;
          const stopped = await stopSessionWithExitVerification(sessionId, { source: 'server-automation', reason: 'Automation execution cancellation requested' });
          return stopped.exitVerification.status === 'exited' || stopped.exitVerification.status === 'not-tracked';
        },
        resumeServerChosenSession: configuration.machineControl !== 'strict',
        spawnSession: spawnAutomationSession,
        ensureReviewObjects: input => ensureAgentTaskReviewObjects({ ...input,
          ...(admitSubprocess ? { admitSubprocess } : {}) }),
        prepareGithubWorktree: (input) => prepareGithubTriggerWorktree({
          ...input,
          ...(admitSubprocess ? { admitSubprocess } : {}),
          managedRoot: join(configuration.happyHomeDir, 'automation-worktrees'),
        }),
        discardGithubWorktree: discardRememberedGithubWorktree,
        sweepRestoredWorktrees: () => sweepRestoredGithubWorktrees({
          store: githubWorktreeTombstones,
          now: Date.now,
          isDirectoryInUse: isAutomationDirectoryInUse,
          discard: discardRememberedGithubWorktree,
        }).catch((error) => {
          logger.debug(`[DAEMON RUN] Restored automation worktree sweep failed: ${error instanceof Error ? error.message : error}`);
        }),
        isSessionRunning: isAutomationSessionRunning,
        isSessionWaitingForUser: isAutomationSessionWaitingForUser,
        usageLimitHold: usageLimitHolds.held,
        getSessionRuntime: sessionId => getCurrentChildren().find(child => child.happySessionId === sessionId)?.runtime,
        stopSession: (sessionId) => {
          stopSession(sessionId, {
            source: 'server-automation',
            reason: 'GitHub worker session outlived the runtime cap',
          });
        },
        isDirectoryInUse: isAutomationDirectoryInUse,
        logDebug: (message) => logger.debug(`[DAEMON RUN] ${message}`),
        });
      },
      logDebug: (message) => logger.debug(`[DAEMON RUN] ${message}`),
      // 정상 tick 은 1분 하트비트 안에 끝난다 (spawn webhook 대기 최대 60초, gh·git 호출은
      // 각자 상한이 있다). 이를 10배 넘기면 끝나지 않는 await 다 — 버리고 새로 시작한다.
      stalledAfterMs: SERVER_AUTOMATION_TICK_STALL_MS,
    });
    const serverAutomationTickRunner = withAutomationQuestionWorker(scheduledServerAutomationTickRunner, questionWorker, {
      isReady: () => questionsReady, log: message => logger.warn(message),
    });
    const sessionFollowupSyncState = createSessionFollowupSyncState();
    const sessionFollowupTickRunner = createAutomationTickRunner({
      runTick: () => runSessionFollowupTick({
        transport: apiMachine.sessionFollowupTransport(),
        decryptPayload: (followup) => {
          try {
            return trustedSessionFollowupPayload(followup, {
              machineSecretKey: machineAutomationKey.secretKey,
              trust: payloadTrust,
              machineId,
              onUnauthenticated: () => recordUnauthenticated(`session follow-up ${followup.id}@${followup.revision}`),
            });
          } catch (error) {
            // The runner reports DECRYPT_FAILED, the only code the server accepts for this; the cause is kept here.
            logger.debug(`[DAEMON RUN] Session follow-up ${followup.id} refused: ${error instanceof Error ? error.message : error}`);
            throw error;
          }
        },
        resolveSession: (sessionId) => {
          const tracked = findTrackedSessionById(sessionId);
          const directory = tracked?.happySessionMetadataFromLocalWebhook?.path ?? tracked?.directory;
          if (!tracked?.encryption || !directory) return null;
          return {
            sessionId,
            directory,
            encryptionKey: tracked.encryption.encryptionKey,
            encryptionVariant: tracked.encryption.encryptionVariant,
            live: hasLiveDaemonChild(sessionId, pidToTrackedSession.values(), isPidAlive, ownsUnresolvedJob),
          };
        },
        sameDirectory: async (left, right) => (
          await resolveAutomationDirectoryMatch(left, right)
        ) === true,
        fetchMessages: async ({ sessionId, afterSeq }) => {
          const messages: EncryptedFollowupMessage[] = [];
          let cursor = afterSeq;
          let complete = false;
          for (let page = 0; page < 100; page += 1) {
            const response = await axios.get<{
              messages?: Array<{
                seq?: unknown;
                localId?: unknown;
                content?: { t?: unknown; c?: unknown };
              }>;
              hasMore?: unknown;
            }>(`${configuration.serverUrl}/v3/sessions/${encodeURIComponent(sessionId)}/messages`, {
              params: { after_seq: cursor, limit: 500 },
              headers: { Authorization: `Bearer ${credentials.token}` },
              timeout: 60_000,
            });
            const pageMessages = Array.isArray(response.data.messages) ? response.data.messages : [];
            let maxSeq = cursor;
            for (const message of pageMessages) {
              if (!Number.isSafeInteger(message.seq) || (message.seq as number) <= cursor
                || message.content?.t !== 'encrypted' || typeof message.content.c !== 'string') {
                throw new Error('session-followup-message-invalid');
              }
              const seq = message.seq as number;
              maxSeq = Math.max(maxSeq, seq);
              messages.push({
                seq,
                localId: typeof message.localId === 'string' ? message.localId : null,
                contentCiphertext: message.content.c,
              });
            }
            if (response.data.hasMore !== true) {
              complete = true;
              break;
            }
            if (maxSeq === cursor) throw new Error('session-followup-pagination-stalled');
            cursor = maxSeq;
          }
          if (!complete) throw new Error('session-followup-pagination-limit');
          return messages;
        },
        decryptMessage: (binding, ciphertext) => decrypt(
          binding.encryptionKey,
          binding.encryptionVariant,
          decodeBase64(ciphertext),
        ),
        encryptUserMessage: (binding, message) => encodeBase64(encrypt(
          binding.encryptionKey,
          binding.encryptionVariant,
          message,
        )),
        ensureSessionRunning: async ({ sessionId }) => {
          // Share the same per-session resume fence as interactive and recovery
          // callers. Bypassing it can double-spawn when a user resume races the
          // follow-up daemon after an idle child exits.
          const result = await resumeSession(sessionId);
          return result.type === 'success'
            ? { ok: true }
            : {
              ok: false,
              error: result.type === 'error' ? result.errorMessage : `unexpected resume result: ${result.type}`,
              retryable: result.type === 'error' && [
                'SESSION_SERVER_UNAVAILABLE',
                'SESSION_ALIVE_ELSEWHERE',
              ].includes(result.code),
            };
        },
        logDebug: (message) => logger.debug(`[DAEMON RUN] ${message}`),
      }, sessionFollowupSyncState),
      logDebug: (message) => logger.debug(`[DAEMON RUN] ${message}`),
    });

    /*
     * The BYOS offline receiver.
     *
     * Absent when no parent origin is configured, and that is deliberate: the
     * adapter returns `undefined` rather than a handler that can only hold, so
     * an unconfigured deployment registers nothing instead of looking like a
     * queue that never drains.
     *
     * `unknown` is not `refused`. A refusal means the request never went out and
     * the parent may re-queue it; `unknown` means nobody can say, and the parent
     * must put it in front of a person. Only a receipt the server acknowledged
     * counts as accepted.
     *
     * Not registered on a managed runtime. This receiver posts as the account
     * (`readAccountToken`), and a managed runtime's `credentials.token` is a
     * managed-daemon token, not an account one — registering here would offer a
     * surface whose every delivery fails at the server, and would do it with a
     * bearer minted for a different purpose. Managed dispatch keeps its own
     * principal gate; nothing about it changes.
     */
    const byosOfflineReceive = managedRuntimeActive ? undefined : createByosOfflineReceiveWiring({
      machineId,
      happyHomeDir: configuration.happyHomeDir,
      serverUrl: configuration.serverUrl,
      readAccountToken: () => credentials.token,
      parentConfigUrl: process.env.HAPPY_APLUS_MCP_CONFIG_URL,
      findTrackedSession: (sessionId) => findTrackedSessionById(sessionId) ?? null,
      // The same per-session resume the follow-up runner uses; `resumeSession`
      // is this scope's closure, not a free function.
      ensureSessionRunning: async ({ sessionId }) => {
        const result = await resumeSession(sessionId, { fromApp: true });
        /*
         * The resume's own classifier, never its message. `errorMessage` is
         * free text assembled from whatever failed — a path, a spawn error, a
         * lookup fault — and this value travels back to the parent. The union
         * is closed: `code` for a refusal, and the result `type` for the one
         * other shape (`requestToApproveDirectoryCreation`), which is not an
         * error and must not be reported as one without saying which it was.
         */
        return result.type === 'success'
          ? { ok: true }
          : { ok: false, error: result.type === 'error' ? result.code : result.type };
      },
      onWakeFailed: ({ sessionId, reason }) => logger.debug(
        `[DAEMON RUN] byos-offline delivered but could not wake ${sessionId}: ${reason}`,
      ),
    });

    // Channel host (Saycode specs/happy-cli-channel-host). Only an ordinary daemon runs one: a
    // managed runtime serves managed RPCs only and the Windows trial admits no other children.
    // Without Node >= 22.13 or a bundled saycode-cli that ships the host, nothing starts and
    // nothing is advertised.
    let channelHost: ChannelHostSupervisor | null = null;
    const channelHostEntry = managedCredential?.ok || standaloneWindows ? null : resolveChannelHostEntry();
    if (channelHostEntry?.ok) {
      const channelHostSessions = createChannelHostSessions({
        accountEncryption: credentials.encryption,
        machine: {
          machineId: machine.id,
          host: os.hostname(),
          os: os.platform(),
          homeDir: os.homedir(),
          happyHomeDir: configuration.happyHomeDir,
          happyLibDir: projectPath(),
          happyToolsDir: join(projectPath(), 'tools', 'unpacked'),
          version: packageJson.version,
        },
        createSession: (input) => api.getOrCreateSession({ ...input, state: { controlledByUser: false } }),
        spawnSession: (options) => spawnSessionAdmitted(options),
        chatResume: {
          state: (sessionId) => {
            const exited = sessionIdToFinishedSession.get(sessionId);
            const child = exited?.childProcess;
            return channelChatProcessState({
              machineId,
              ready: launchReadiness.isReady() && launchReadiness.restartDeadline() === null,
              launching: pendingMachineStarts.has(sessionId) || resumeInFlight.has(sessionId) || recoveryInFlight.has(sessionId)
                || writeScopeRuntime?.isApplying(sessionId) === true,
              live: hasLiveDaemonChild(sessionId, pidToTrackedSession.values(), isPidAlive, ownsUnresolvedJob),
              exited: exited?.encryption?.encryptionVariant === 'dataKey' && !readCheckpointSpawnContext(exited.agentEnvironment ?? {})
                && exited.agentEnvironment?.[MANUAL_PERSONAL_ENV] === undefined
                ? {
                  idleExit: !!child && (child.exitCode !== null || child.signalCode !== null) && idleStoppedChannelChildren.has(exited),
                  metadata: exited.happySessionMetadataFromLocalWebhook,
                }
                : undefined,
            });
          },
          resume: (sessionId, options) => {
            const binding = readSetupTokenResumeSelection(sessionIdToFinishedSession.get(sessionId)?.agentEnvironment)?.binding;
            return resumeRememberingEnvironment(sessionId, {
              ...options,
              channelHostChat: true,
              ...(binding ? { aiAuthRequirement: { version: 1, kind: 'organization', companyId: binding.companyId } } : {}),
            });
          },
        },
        spawnWithSessionKey: async (options, dataKey) => {
          const runtime = await machineRotationFor(options);
          if (!runtime) return null;
          channelSessionKeys.set(options, dataKey);
          channelRotationRuntimes.set(options, runtime);
          try { return await spawnSessionAdmitted(options); } finally { channelSessionKeys.delete(options); channelRotationRuntimes.delete(options); }
        },
      });
      const channelHostDirs = channelHostDirectories(configuration.happyHomeDir);
      channelHost = createChannelHostSupervisor({
        spawnChild: () => spawnChannelHostChild(channelHostEntry.entry, configuration.happyHomeDir),
        buildInit: () => ({
          v: 1,
          chatResume: 1,
          dataDir: channelHostDirs.dataDir,
          extensionsDir: channelHostDirs.extensionsDir,
          machine: {
            id: machine.id,
            platform: os.platform(),
            hostname: daemonMachineMetadata.host,
            homeDir: os.homedir(),
            // What this daemon advertises for the machine. It has no filesystem scope to report.
            capabilities: {
              channelSupport: CHANNEL_SUPPORT_CAPABILITY,
              mcpCallerGrantPublicKey: encodeBase64(mcpCallerGrantKeyPair.publicKey),
              happyCliVersion: packageJson.version,
            },
          },
          happyBaseUrl: configuration.serverUrl,
          happy: {
            token: credentials.token,
            secret: credentials.encryption.type === 'legacy' ? encodeBase64(credentials.encryption.secret) : null,
          },
        }),
        onAdvertisement: (advertisement) => apiMachine.setChannelHostAdvertisement(advertisement),
        handleRequest: (method, params) => channelHostSessions.handle(method, params),
        log: (code) => logger.debug(`[channel-host] ${code}`),
      });
      const host = channelHost;
      automationDeliverySend = (request, onRefused) => host.deliver(request, onRefused);
    } else if (channelHostEntry) {
      logger.debug(`[channel-host] not started: ${channelHostEntry.code}`);
    }

    const ownedRegistration = async () => {
      const [currentCredentials, settings] = await Promise.all([readCredentials(), readSettings()]);
      if (!currentCredentials || settings.machineId !== machineId) throw new Error('identity-changed');
      // Never replace the running daemon's registration with a descriptor's claims.
      if (JSON.stringify(currentCredentials) !== JSON.stringify(credentials)) throw new Error('identity-changed');
      return { machineId, credentials: currentCredentials, epoch: String(process.pid) };
    };
    const liveLaunch = (tracked: TrackedSession) => tracked.pid > 0 && isPidAlive(tracked.pid);
    // HAPPY_OWNER_CONTACT_V1=0: the route refuses and agent-caller-binding answers only owned-journal sources.
    // D5: a released daemon verifies A+ ownership documents with the pinned public trust unless the environment names its own.
    const ownershipOrigin = ownershipHappyOrigin(configuration.serverUrl), ownershipEnv = ownershipTrustEnv(process.env, ownershipOrigin);
    callerLaunches = createAgentCallerLaunches({ enabled: ownerContactSwitchOn(process.env),
      identity: createOwnedContactIdentity(ownershipOrigin, ownedRegistration),
      trust: () => readOwnerContactTrust({ HAPPY_APLUS_STUDIO_ORIGIN: process.env.HAPPY_APLUS_STUDIO_ORIGIN, ...ownershipEnv }, ownershipOrigin), trackedByPid: pid => pidToTrackedSession.get(pid), live: liveLaunch,
      // Desktop #3924: a restart keeps vouching for the very host processes it vouched for. Windows has no `ps`, so it keeps forgetting.
      ...(process.platform === 'win32' ? {} : { store: createAgentCallerBindingStore(join(configuration.happyHomeDir, 'owner-contact-bindings.json')), processStartedAt: getProcessStartedAt }) });
    const ownedSpawn = createOwnedSpawnRuntime({ home: configuration.happyHomeDir, happyOrigin: ownershipOrigin, env: ownershipEnv,
      registration: ownedRegistration,
      // Owned children on the Windows launcher keep the daemon-held binding until its owner-contact pipe is accepted
      // on a real PC (Desktop specs/windows-owner-contact-pipe R7).
      launchCallers: { query: raw => callerLaunches!.query(raw), currentCaller: sessionId => callerLaunches!.currentCaller(sessionId),
        available: () => !standaloneWindows && callerLaunches!.available() },
      metadata: daemonCreatedSessionMetadata,
      rotation: (options, companyId) => options.agentPlan ? Promise.resolve(null) : companyId ? machineRuntimeFor(companyId) : machineRotationFor(options),
      start: (options, launch) => { if (launch) ownedMachineLaunches.set(options, launch); return ownedStartGuard.start(options, () => spawnSessionAdmitted(options)); },
      tracked: sessionId => findTrackedSessionById(sessionId) ?? sessionIdToFinishedSession.get(sessionId), live: liveLaunch,
      persist: persistDaemonCreatedSession,
    });
    if (!managedRuntimeActive && !standaloneWindows && machine.encryptionVariant === 'dataKey' && deviceKeys && deviceEnrollment && trustedStudioOrigin) {
      const enrollment = deviceEnrollment;
      orgSubagent = createOrgSubagentRuntime({ home: configuration.happyHomeDir, machineId, studioOrigin: trustedStudioOrigin,
        endpointStorePath: join(os.homedir(), '.happy', 'org-llm-endpoints.json'),
        warn: message => logger.warn(message),
        happyOrigin: new URL(configuration.serverUrl).origin, keys: deviceKeys, strict: () => configuration.machineControl === 'strict',
        pin: companyId => enrollment.orgPin(companyId), records: readPersistedSessions,
        registration: async () => {
          return readOrgSubagentRegistration({ machineId, credentials, happyOrigin: new URL(configuration.serverUrl).origin,
            read: async () => { const [credentials, settings] = await Promise.all([readCredentials(), readSettings()]); return { credentials, settings }; } });
        },
        metadata: options => ({ path: options.directory, host: os.hostname(), version: packageJson.version, os: os.platform(), machineId,
          homeDir: os.homedir(), happyHomeDir: configuration.happyHomeDir, happyLibDir: projectPath(), happyToolsDir: join(projectPath(), 'tools', 'unpacked'),
          flavor: options.agent ?? 'claude', startedFromDaemon: true, startedBy: 'daemon', lifecycleState: 'running', lifecycleStateSince: Date.now() }),
        sync: raw => aiCredentialRuntime.orgLlmEndpointSync(raw), environment: selection => aiCredentialRuntime.sessionEnvironment('claude', selection),
        reportParent: async sessionId => {
          const selection = readOrgEndpointResumeSelection(readPersistedSessions()[sessionId]?.agentEnvironment);
          if (selection) await orgEndpointStartReports.resendIfPending(sessionId, { bindingId: selection.bindingId, targetId: selection.candidates[0]! });
        },
        start: options => spawnSessionAdmitted(options),
        persist: async (session, agentEnvironment) => {
          const prior = readPersistedSessions()[session.id];
          return persistSessionDurably(session.id, { ...prior, encryptionKey: encodeBase64(session.encryptionKey), encryptionVariant: session.encryptionVariant,
            seq: session.seq, metadataVersion: session.metadataVersion, agentStateVersion: session.agentStateVersion, metadata: session.metadata,
            agentEnvironment: { ...prior?.agentEnvironment, ...agentEnvironment }, savedAt: Date.now(), lastProcessedSeq: 0 }).status === 'committed';
        },
      });
    }
    // Switch off: no lookup, so every launch is exactly the existing one.
    if (ownerContactSwitchOn(process.env)) ownedLaunchLineage = sessionId => ownedSpawn.launchLineage(sessionId);
    ownedPipeOnlyLaunch = options => ownedSpawn.pipeOnlyLaunch(options);
    const prepareBrowserSessionReconnect = createBrowserSessionReconnect();
    // Set RPC handlers
    const scodeRelay = scodeDesktopRelay;
    // Same PCs as the relay: the person's Desktop that holds this PC's key manages its folders on the customer lane.
    const remoteFolders = scodeRelay ? createRemoteFolderApproval({
      happyHomeDir: configuration.happyHomeDir,
      rpcAllowedRootMode: () => resolveMachineLockdownPolicy().rpcAllowedRootMode,
    }) : null;
    apiMachine.setRPCHandlers({
      ...(managedRuntimeActive ? {} : { sessionRetention }),
      ...(scodeRelay ? { scodeRelay: (params: unknown) => scodeRelay.rpc(params) } : {}),
      ...(remoteFolders ? { remoteFolders } : {}),
      // aplus-dev-studio specs/cross-machine-agent-delegation: links a person installed from Desktop.
      ...(managedRuntimeActive || standaloneWindows ? {} : { agentDelegation: {
        store: createAgentDelegationStore({ path: join(configuration.happyHomeDir, 'agent-delegation.json'), log: message => logger.debug(message) }),
        isSessionLive: sessionId => hasLiveDaemonChild(sessionId, pidToTrackedSession.values(), isPidAlive, ownsUnresolvedJob),
        readSessionVariant: sessionId => readPersistedSessions()[sessionId]?.encryptionVariant ?? null,
        stopSession: sessionId => stopSession(sessionId, { source: 'agent-delegation', reason: 'record-failed', mode: 'force' }),
        concurrencyLimit: delegationConcurrencyLimit({ cpuCount: os.cpus().length, totalMemoryBytes: os.totalmem() }),
        // R17–R22: the linked machine reads and prompts through here; the session key never leaves this machine.
        relay: createAgentDelegationRelayHost({
          serverUrl: configuration.serverUrl,
          machineId,
          token: async () => credentials.token,
          readSessions: readPersistedSessions,
          sessionsStamp: () => { try { const stat = statSync(configuration.sessionsFile); return `${stat.mtimeMs}:${stat.size}`; } catch { return null; } },
          isSessionLive: sessionId => hasLiveDaemonChild(sessionId, pidToTrackedSession.values(), isPidAlive, ownsUnresolvedJob),
          relationHost: () => readAgentRelationHost({ serverUrl: configuration.serverUrl, settings: () => readSettings(), credentials: readCredentials }),
        }),
      } }),
      ownedSpawn,
      orgSubagent,
      appWarmTurn: async (params: unknown) => appWarmTurnGrants.deliver(params),
      readSessionEncryption: sessionId => {
        const persisted = readPersistedSessions()[sessionId];
        return persisted ? { encryptionKey: persisted.encryptionKey, encryptionVariant: persisted.encryptionVariant } : null;
      },
      daemonSessionState: createDaemonSessionStateHandler(getCurrentChildren, (sessionId) => { const screen = lentScreen(sessionId); return screen.lending() && screen.published(); }),
      byosOfflineReceive,
      difficultyRouting: difficultyRoutingHost,
      ...(channelHost ? { channelHostCall: channelHost.call } : {}),
      spawnSession: requestEnvironments.rememberSpawn(spawnSessionAdmitted),
      resumeSession: resumeRememberingEnvironment,
      recoverSession: requestEnvironments.rememberResume(
        async (sessionId: string, options: Parameters<typeof recoverSession>[1]) => restartRefusal('resume') ?? admittedLaunches.track(() => recoverSession(sessionId, options)),
        sessionId => !recoveryInFlight.has(sessionId),
      ),
      stopSession,
      stopSessionWithExitVerification,
      requestShutdown: () => {
        if (standaloneWindows) throw new Error('Standalone Windows sessions require authenticated drain and commit');
        requestShutdown('happy-app');
      },
      ...(standaloneWindows ? {} : {
        forceRestartHandoff: async () => restartDrainRuntime
          ? restartDrainRuntime.forceHandoff()
          : { ok: false as const, code: 'no-pending-handoff' as const },
      }),
      portRegistry,
      automationStore,
      aiCredentialRuntime,
      setupTokenCapacityBarrier: setupTokenCapacityFence.barrier,
      ...(personalBrowserWatch ? { browserSessionPrepare: async (sessionId: string) => {
        if (!personalDesktopLogin || !personalBrowserNative) return { supported: false };
        const login = personalDesktopLogin, native = personalBrowserNative;
        return prepareBrowserSessionReconnect({
          sessionId,
          current: async () => {
            if (personalDesktopLogin !== login) return false;
            await createDesktopBrowserLoginClient(login, login).check();
            return personalDesktopLogin === login;
          },
          registered: async () => {
            const reply = await createNativeBrokerRequest(native)(native.socketPath, 'GET', '/v1/sessions', {});
            if (reply.status !== 200 || !reply.body.ok || !Array.isArray(reply.body.result)) throw Error('DESKTOP_BROWSER_LOGIN_REQUIRED');
            return reply.body.result.some((row: { agentSessionId?: string; revoking?: boolean }) => row.agentSessionId === sessionId && row.revoking === false);
          },
          target: () => {
            if (sessionId.startsWith('PID-')) throw Error('Invalid browser session');
            const target = findStopTarget(sessionId);
            if (!target || target.session.happySessionId !== sessionId) return undefined;
            const child = target.session.childProcess;
            return { pid: target.pid, token: target.session, owned: target.session.startedBy === 'daemon' && child?.pid === target.pid && child.exitCode === null && child.signalCode === null && !child.killed };
          },
          startTime: readBrowserTaskPidStartTime,
          alive: isPidAlive,
          stop: () => stopSession(sessionId, { mode: 'if-not-busy', source: 'desktop-browser-reconnect', reason: 'browser-login-ready' }),
        });
      } } : {}),
      // A personal runtime may activate after this registration: resolve the broker per call.
      ...(browserTaskBroker || personalBrowserWatch ? {
        browserSessionWaiting: async (sessionId: string) => heldBrowserAttentions.answerWaiting(sessionId)
          || (browserTaskBroker ? browserTaskBroker.waiting(sessionId) : false),
      } : {}),
      autonomousQualityGate: createAutonomousQualityGateRpcHandlers(autonomousQualityGateRegistry, {
        // The session process records what its organization enforces; an older runtime records nothing (R24).
        refuseStart: (request) => {
          if (!orgRequirementsSessions.readSessionSummary(request.sessionId)?.autopilotDisabled) return null;
          orgRequirementsDaemonAudit.record({
            at: Date.now(), item: 'autopilot.enabled', requested: 'autonomous-quality-gate', applied: null,
            reason: 'requirement_autopilot_disabled', revision: null, companyId: null,
          });
          return 'requirement_autopilot_disabled';
        },
      }),
      checkpoint: {
        retireWorktree: (params) => new CheckpointRetention(join(configuration.happyHomeDir, 'checkpoints')).retireWorktree(params),
        ...createCheckpointRpcHandlers({
        checkpointRoot: join(configuration.happyHomeDir, 'checkpoints'),
        ...(admitSubprocess ? { admitSubprocess, reserveLegacyDispatch } : {}),
        resolveAuthority: (sessionId) => resolveCheckpointSessionAuthority({
          sessionId,
          trackedSession: findTrackedSessionById(sessionId),
          checkpointRoot: join(configuration.happyHomeDir, 'checkpoints'),
          platform: process.platform,
        }),
        resolveEventPublisher: async (sessionId) => {
          const trackedSession = findTrackedSessionById(sessionId);
          if (!trackedSession?.encryption) return null;
          return createCheckpointEventPublisher({
            // A protected conversation takes only its own session credential for its events (fresh for this operation).
            token: workMachine ? (await workMachine.device.renew(sessionId)).token : credentials.token,
            sessionId,
            encryption: trackedSession.encryption,
          });
        },
        restartSession: restartCheckpointSession,
        refreshSession: (authority) => restartCheckpointSession(authority, true),
      }) },
      // specs/daemon-spawn-project-link — a session created by `agent spawn` has no way to
      // register itself with A+ (its credential does not authenticate /api/*), so the daemon
      // reports it here. The request is bounded inside linkSpawnedProjectSession and
      // settles before the RPC response so Desktop can load the child immediately.
      // A failed link is logged but never turns a live child into a failed spawn.
      linkSpawnedSession: async ({ sessionId, directory }) => {
        const result = await linkSpawnedProjectSession({
          configUrl: process.env.HAPPY_APLUS_MCP_CONFIG_URL,
          machineToken: credentials.token,
          machineId,
          sessionId,
          directory,
          logDebug: (message) => logger.debug(`[DAEMON RUN] [spawn-link] ${message}`),
        });
        if (!result.ok) {
          logger.debug(`[DAEMON RUN] [spawn-link] Spawned session project link failed: ${result.error}`);
        }
      },
    });
    const getRuntimeActivity = () => ({
      activeSessionCount: (standaloneWindows?.owner.unresolvedLaunchCount ?? 0)
        + getCurrentChildren().filter(session => !standaloneWindows?.owner.ownsRoot(session.pid) && isPidAlive(session.pid)).length
        + getDaemonTerminalSessionCount(),
      activeAutomationCount: Number(automationTickRunner.isRunning())
        + Number(serverAutomationTickRunner.isRunning())
        + Number(scriptAutomationTickRunner.isRunning())
        + Number(sessionFollowupTickRunner.isRunning())
        + activeServerAutomationLeaseCount,
    });
    // aplus terminal-survive-runner-restart HR3·HR5: what a restart does with worker terminals.
    // The installed bundle is read each time — it is what the next daemon runs from.
    const terminalSurvivalFor = (intent: 'restart' | 'stop', reason: Parameters<typeof decideTerminalSurvival>[0]['reason']): TerminalSurvivalDecision | null =>
      terminalWorkers.enabled ? decideTerminalSurvival({
        platform: process.platform,
        workersEnabled: true,
        intent,
        reason,
        installedProtocolMatches: installedWorkerProtocolMatches(),
        recordsReadable: terminalWorkers.recordsReadable(),
      }) : null;
    const survivesRestart = (entry: DaemonTerminalEntry) => isWorkerPtySession(entry.session);
    // A pending handoff restarts for `bundle-replaced`; an open drain says its own reason.
    const restartKeepsWorkerTerminals = () => {
      const view = restartDrainRuntime?.controller.current();
      return (view ? terminalSurvivalFor(view.intent, view.reason) : terminalSurvivalFor('restart', 'bundle-replaced'))?.terminals === 'keep';
    };
    const getRestartDrainActivity = (): RestartDrainActivity => {
      const now = Date.now();
      return {
        inTurnCount: countInTurnSessions(
          getCurrentChildren().filter(session => !standaloneWindows?.owner.ownsRoot(session.pid) && isPidAlive(session.pid)),
          // A session first seen under a minute ago with no report yet counts as in a turn (R11).
          { now, knownSince: (pid) => Math.max(daemonStartedAt, pidToAdoptedAt.get(pid) ?? 0, sessionStartTimes.get(pid) ?? 0) },
        ) + admittedLaunches.count(),
        automationCount: getRuntimeActivity().activeAutomationCount,
        busyTerminalCount: getBusyDaemonTerminalCount(now, undefined, restartKeepsWorkerTerminals() ? survivesRestart : undefined),
        openTerminalCount: getDaemonTerminalSessionCount(),
      };
    };
    // Bundle handoff: tear this daemon down and start the installed bundle's. Preflight has
    // already run by the time this is called (drain runtime).
    let handingOffToInstalledBundle = false;
    const handOffToInstalledBundle = async () => {
      handingOffToInstalledBundle = true;
      // This process exits whatever the handoff result, so bash admission closes here.
      const bashRpcsDrained = drainBashRpcs();
      const handoffResult = await handoffToReplacedBundle({
        preflightReplacement: async () => true,
        teardownCurrentDaemon: async () => {
          scriptAutomationTickRunner.pause();
          const scriptWorkerStopped = stopScriptWorker();
          await drainWorktreeOperations();
          clearInterval(restartOnStaleVersionAndHeartbeat);
          stopWorkMachineCredential();
          await stopUsageRecovery();
          await checkpointRetentionSchedule.stop();

          // Release ownership BEFORE spawning the new daemon. Otherwise the spawned
          // `happy daemon start` reads our still-present daemon.state.json, sees
          // isDaemonRunningCurrentlyInstalledHappyVersion() === true, and exits —
          // leaving nothing running once we also exit.
          stopPersonalProbes();
          claudeSwapSupervisor.shutdown();
          await scriptWorkerStopped;
          // Before the replacement exists: it starts its own host, and two hosts must never
          // overlap. stop() returns only once the child has exited (SIGKILL after its grace).
          await channelHost?.stop();
          await bashRpcsDrained;
          apiMachine.shutdown();
          await stopControlServer();
          // Kept by a ready drain → left running for the replacement; otherwise closed (HR3).
          await terminalWorkers.stop();
          await writeScopeRuntime?.close();
          await standaloneWindows?.owner.close();
          await residentModules?.close();
          await stopBrowserBridge();
          await cleanupDaemonState();
          try {
            await teardownManagedRuntime();
          } finally {
            // The daemon lock is this process's, not the managed store's:
            // a teardown that keeps the writer lock still has to let go of
            // the lock file, or nothing can start after this exit.
            await releaseDaemonLock(daemonLockHandle);
            await stopCaffeinate();
          }
        },
        spawnReplacement: (attempt) => {
          logger.debug(`[DAEMON RUN] Spawning replacement daemon (attempt ${attempt})`);
          // startDetached, not spawnDetached: the replacement counts only
          // once `daemon start` confirms a daemon actually came up. On
          // 2026-08-25 it exec'd fine and then failed to start one, and
          // reporting success on exec alone cost six hours of no daemon.
          return startDetachedHappyCLI(['daemon', 'start'], {
            stdio: captureSpawnOutputStdio(
              'daemon-handoff-replacement.log',
              `handoff from pid ${process.pid} (attempt ${attempt})`,
            ),
          });
        },
      });

      if (handoffResult === 'handed-off') {
        logger.debug('[DAEMON RUN] Replacement daemon started; exiting');
        process.exit(0);
      }
      // Teardown already released the socket, control server, state file
      // and lock, so this process is no longer a working daemon. Exiting
      // non-zero at least makes the machine's daemon loss visible instead
      // of leaving a hollow process behind.
      logger.debug('[DAEMON RUN] FATAL: replacement daemon never started after handoff; this machine now has no daemon');
      process.exit(1);
    };
    // aplus specs/codexcli-daemon-restart-drain — the Windows standalone trial keeps its own
    // shutdown drain and never advertises this one (two drains must not coexist).
    const drainRuntime = standaloneWindows ? null : createDaemonRestartDrainRuntime({
      instanceId: restartDrainControlPort.instanceId,
      activity: getRestartDrainActivity,
      closeAdmission: (deadlineAt) => {
        launchReadiness.closeForRestart(deadlineAt);
        automationTickRunner.pause();
        serverAutomationTickRunner.pause();
        scriptAutomationTickRunner.pause();
        sessionFollowupTickRunner.pause();
      },
      reopenAdmission: () => {
        launchReadiness.reopenAfterRestartDrain();
        resumeAutomationRunnersAfterFailedHandoff({
          legacyAutomationEnabled: apiMachine.shouldRunLegacyAutomationScheduler(),
          legacyRunner: automationTickRunner,
          serverRunner: serverAutomationTickRunner,
        });
        sessionFollowupTickRunner.resume();
        scriptAutomationTickRunner.resume();
      },
      // The ready drain's point of no return: bash admission closes before the terminals go.
      // Worker terminals the drain keeps stay as they are (HR3); everything else closes, as before.
      closeTerminalsForRestart: async (view) => {
        void drainBashRpcs();
        const keep = terminalSurvivalFor(view.intent, view.reason)?.terminals === 'keep';
        terminalWorkers.setKeeping(keep);
        if (terminalWorkers.enabled) logger.debug(`[TERMINAL-WORKER] restart ${view.intent}/${view.reason}: worker terminals ${keep ? 'kept' : 'closed'}`);
        return apiMachine.closeDaemonTerminalsForRestart(keep ? survivesRestart : undefined);
      },
      terminalSurvival: (view) => terminalSurvivalFor(view.intent, view.reason),
      preflightReplacement: () => preflightInstalledHappyCLI(),
      handOff: handOffToInstalledBundle,
      shutdown: () => requestShutdown('happy-cli'),
      publishLifecycle: () => apiMachine.publishRestartLifecycle(),
      happyHomeDir: configuration.happyHomeDir,
      cliVersion: packageJson.version,
      log: (message) => logger.debug(message),
    });
    restartDrainRuntime = drainRuntime;
    apiMachine.setTerminalSurvivalProvider(() => terminalWorkers.state());
    if (drainRuntime) {
      apiMachine.setRestartLifecycleProvider(() => drainRuntime.lifecycle());
      onSighup = () => { void drainRuntime.sighup(); };
    }
    apiMachine.setRuntimeActivityProvider(() => ({
      ...getRuntimeActivity(),
      ...(drainRuntime ? { inTurnCount: getRestartDrainActivity().inTurnCount } : {}),
    }));
    const checkpointRetention = new CheckpointRetention(join(configuration.happyHomeDir, 'checkpoints'));
    const checkpointRetentionSchedule = new CheckpointRetentionSchedule({
      collect: (now) => checkpointRetention.collect(now),
      isIdle: () => {
        const activity = getRuntimeActivity();
        return activity.activeSessionCount === 0 && activity.activeAutomationCount === 0;
      },
      onError: (error) => logger.debug(`[checkpoint-retention] ${String(error)}`),
    });
    void checkpointRetentionSchedule.tick();

    // aplus specs/e2ee-machine-control-boundary F8 — a strict machine moves to a new company key only on
    // a declaration signed by the organization key it pinned through device approval.
    if (configuration.machineControl === 'strict' && deviceEnrollment && !managedCredential?.ok) {
      const enrollment = deviceEnrollment;
      apiMachine.setCompanyKeyReseedHandler(createCompanyKeyReseedHandler({
        machineId,
        pins: { get: (companyId) => enrollment.orgPin(companyId) },
        reseed: (target) => reseedCompanyKey({
          credentials,
          machineId,
          serverPublicKey,
          metadata: daemonMachineMetadata,
          io: createMachineControlIo({ token: credentials.token, machineId }),
          target,
        }),
        launches: {
          close: () => launchReadiness.closeForRestart(Date.now() + COMPANY_KEY_RESEED_RESTART_MS),
          reopen: () => launchReadiness.reopenAfterRestartDrain(),
        },
        // After the answer has gone out under the old key: everything read once at start still names it.
        onChanged: () => { setTimeout(() => { void handOffToInstalledBundle(); }, 1_000); },
      }));
    }

    // All launch dependencies and RPC handlers now exist; early HTTP requests were refused.
    launchReadiness.markReady();
    // Connect to server
    apiMachine.connect();
    // Clears requests a previous daemon left in the state and tells the Desktop this daemon serves them.
    void scodeDesktopRelay?.advertise();
    if (remoteFolders) void apiMachine.updateDaemonState((state) => ({ ...(state ?? { status: 'running' }), remoteFolderApproval: 1 }));
    if (workMachine) {
      stopWorkMachineCredential = watchWorkMachineCredential({
        initial: workMachine.initial,
        renew: () => workMachine.device.renew(),
        apply: renewed => {
          credentials.token = renewed.token;
          apiMachine.replaceToken(renewed.token);
        },
        retrying: () => logger.warn('[DAEMON RUN] Work machine credential refresh will retry'),
        stop: reason => {
          launchReadiness.closeForRestart(Date.now());
          apiMachine.stopForExpiredCredential();
          requestShutdown('exception', `Work machine execution credential ${reason}`);
        },
      });
    }
    channelHost?.start();
    // Script automation has its own readiness. Docker must not delay machine presence or RPC.
    void scriptRuntime?.start();

    // Emit session-end events for dead sessions from previous daemon run
    if (deadSessionsToCleanup.length > 0) {
      logger.debug(`[DAEMON RUN] Cleaning up ${deadSessionsToCleanup.length} dead sessions from previous run`);
      for (const dead of deadSessionsToCleanup) {
        if (!dead.happySessionId || !persistedSessions[dead.happySessionId]) {
          removeDeferredContinuationContextFile(dead.deferredContinuationContextFile);
        }
        if (dead.happySessionId) {
          const deadSessionId = dead.happySessionId;
          // A protected conversation takes only its own session credential for its events.
          (workMachine ? workMachine.device.renew(deadSessionId).then(({ token }) => token) : Promise.resolve(undefined))
            .then(token => api.postSessionEvent(deadSessionId, 'session-end', '', token))
            .catch((error) => {
              logger.debug(`[DAEMON RUN] Failed to emit session-end for dead session ${deadSessionId}: ${error}`);
            });
        }
      }
    }

    // Every 60 seconds by default:
    // 1. Prune stale sessions
    // 2. Check if daemon needs update
    // 3. If outdated, restart with latest version
    // 4. Write heartbeat
    const heartbeatIntervalMsEnv = Number(process.env.HAPPY_DAEMON_HEARTBEAT_INTERVAL);
    const heartbeatIntervalMs = Number.isFinite(heartbeatIntervalMsEnv) && heartbeatIntervalMsEnv > 0
      ? heartbeatIntervalMsEnv
      : 60_000;
    const idleReaperConfig = readDaemonSessionIdleReaperConfig(process.env, { managedRuntimeActive });
    const emptySessionReaperMs = readEmptySessionReaperMs(process.env);
    const staleRuntimeRestartConfig = readStaleRuntimeRestartConfig(process.env);
    let heartbeatRunning = false
    const restartOnStaleVersionAndHeartbeat = setInterval(async () => {
      if (heartbeatRunning) {
        return;
      }
      heartbeatRunning = true;
      void checkpointRetentionSchedule.tick();

      if (process.env.DEBUG) {
        logger.debug(`[DAEMON RUN] Health check started at ${new Date().toLocaleString()}`);
      }

      /*
       * A managed runtime's credential is renewed by the parent while this
       * process runs, and it expires if nobody does.
       *
       * Checked on the beat that already exists rather than on a timer of its
       * own: a second loop would have to be stopped in every shutdown path,
       * and one that was missed would keep a dead runtime alive.
       *
       * A renewal only changes what the **next** connection presents. The live
       * socket authenticated when it opened and is left alone — dropping it to
       * apply a token it does not need would interrupt running work.
       */
      if (managedCredentialState) {
        const action = readManagedCredentialAction({
          stateDir: managedCredentialState.stateDir,
          expectedMachineId: managedCredentialState.machineId,
          current: managedCredentialState.current,
          now: Date.now(),
        });
        if (action.kind === 'renewed') {
          apiMachine.replaceToken(action.token);
          managedCredentialState.current = { token: action.token, expiresAt: action.expiresAt };
          logger.debug('[DAEMON RUN] Managed credential renewed');
        } else if (action.kind === 'stop') {
          // Not retried and not degraded: reconnecting with a dead bearer looks
          // like a network fault to everyone while the parent already knows
          // this runtime is no longer authorised.
          logger.debug(`[DAEMON RUN] Managed credential ${action.reason}; stopping the machine socket`);
          managedCredentialState = null;
          apiMachine.stopForExpiredCredential();
        }
      }

      // Prune stale sessions
      for (const [pid, _] of pidToTrackedSession.entries()) {
        if (!standaloneWindows?.owner.ownsRoot(pid) && !isPidAlive(pid)) {
          logger.debug(`[DAEMON RUN] Removing stale session with PID ${pid} (process no longer exists)`);
          onChildExited(pid);
        }
      }
      // Externally started sessions have no exit event to clear their entry.
      for (const pid of pidToStoppedSessionId.keys()) {
        if (!isPidAlive(pid)) pidToStoppedSessionId.delete(pid);
      }

      // Reclaim sessions whose runtime stopped reporting entirely (dead process
      // with a live PID). Independent of the server flow so a genuine leak
      // doesn't wait out the 24h idle cut.
      sweepZombieSessions({
        trackedSessions: getCurrentChildren(),
        sessionStartTimes,
        daemonStartedAt,
        stopSession,
        silenceMs: idleStopGuardConfig.hardCapMs,
        logDebug: (message) => logger.debug(`[DAEMON RUN] ${message}`),
      });

      // Reclaim never-used sessions (project opened, no prompt ever sent). These
      // report a live-but-idle runtime forever, so neither the zombie sweep nor
      // the turn-end reap catches them; without this they wait out the 24h cut.
      if (emptySessionReaperMs !== undefined) {
        sweepEmptySessions({
          trackedSessions: getCurrentChildren(),
          sessionStartTimes,
          stopSession,
          emptyReaperMs: emptySessionReaperMs,
          batchMax: idleReaperConfig.batchMax,
          logDebug: (message) => logger.debug(`[DAEMON RUN] ${message}`),
        });
      }

      if (!idleReaperConfig.disabled) {
        await runDaemonSessionIdleReaperTick({
          machineId,
          serverUrl: configuration.serverUrl,
          credentialsToken: credentials.token,
          trackedSessions: getCurrentChildren(),
          sessionStartTimes,
          stopSession,
          ...(idleReaperConfig.idleAfterMs !== undefined ? { idleAfterMs: idleReaperConfig.idleAfterMs } : {}),
          ...(idleReaperConfig.presenceStaleMs !== undefined ? { presenceStaleMs: idleReaperConfig.presenceStaleMs } : {}),
          ...(idleReaperConfig.turnEndReaperMs !== undefined ? { turnEndReaperMs: idleReaperConfig.turnEndReaperMs } : {}),
          batchMax: idleReaperConfig.batchMax,
          logDebug: (message) => logger.debug(`[DAEMON RUN] ${message}`),
        });
      }

      // Check if daemon needs update by detecting whether `dist/index.mjs` was
      // replaced on disk since the daemon started (npm install rewrites the file).
      // This must run before automation triggers. Starting a detached tick and
      // then tearing down the control server in the same heartbeat loses the
      // spawned session's webhook, report and project link.
      // A deleted install (worktree removed, app moved or trashed) can no longer spawn sessions, yet
      // this process would keep the machine online and fail every start on it. Go offline instead.
      // heartbeatRunning stays set: no later beat runs while the shutdown proceeds.
      if (bundleRemovalWatcher?.check() && !standaloneWindows?.candidateId) {
        logger.debug(`[DAEMON RUN] Spawn entrypoint ${spawnEntrypoint} has been missing for ${BUNDLE_REMOVAL_GRACE_MS / 1000}s; the install was removed, shutting down`);
        requestShutdown('exception', `Installed bundle removed: ${spawnEntrypoint}`);
        return;
      }
      let bundleReplaced = false;
      if (bundleWatcher && !standaloneWindows?.candidateId) {
        // A file temporarily missing (mid-install) reads as not replaced — retried next heartbeat.
        bundleReplaced = bundleWatcher.check();
      }
      // aplus codexcli-daemon-restart-drain R4: pre-wait without closing admission, hand off at the
      // first quiet moment, drain only at the caps. Decided before this beat's automation ticks.
      const handoffAutomation = drainRuntime
        ? await drainRuntime.heartbeat(bundleReplaced)
        : 'run-automations';
      // A hand-off may have started meanwhile: its teardown marks the state file stopped and
      // releases the lock, and a heartbeat write after that would claim the file back.
      if (handingOffToInstalledBundle) {
        heartbeatRunning = false;
        return;
      }
      // Session processes outlive a daemon update and keep the old code: stop idle ones so the
      // next input resumes them on this runtime (aplus specs/stale-runtime-session-restart).
      // Not while this daemon is itself about to be replaced — a resume would be refused meanwhile.
      if (handoffAutomation === 'run-automations' && !bundleReplaced && !managedRuntimeActive && !staleRuntimeRestartConfig.disabled) {
        sweepStaleRuntimeSessions({
          trackedSessions: getCurrentChildren(),
          sessionStartTimes,
          daemonVersion: packageJson.version,
          stopSession,
          retentionProtects: (session) => {
            try { return retentionProtects(sessionRetention.record(session.happySessionId!), session.runtime, Date.now()); }
            catch { return true; }
          },
          quietMs: staleRuntimeRestartConfig.quietMs,
          batchMax: idleReaperConfig.batchMax,
          logDebug: (message) => logger.debug(`[DAEMON RUN] ${message}`),
        });
      }
      if (handoffAutomation === 'run-automations') {
        // Scheduled automations tick — 하트비트 케이던스로 기동하되 await하지
        // 않는다(detach). spawn webhook 대기가 하트비트의 나머지 임무(자가
        // 업그레이드 감지·상태 기록)를 막거나 heartbeatRunning 가드로 다음 틱을
        // 스킵시키지 않게 하기 위함이다. 중복 기동은 러너의 자체 가드가 막고,
        // 스킵된 due는 claim이 실행 직전에만 반영되므로 다음 tick이 집어간다.
        if (apiMachine.shouldRunLegacyAutomationScheduler()) automationTickRunner.trigger();
        serverAutomationTickRunner.trigger();
        scriptAutomationTickRunner.trigger();
        sessionFollowupTickRunner.trigger();
      }

      // Before wrecklessly overriting the daemon state file, we should check if we are the ones who own it
      // Race condition is possible, but thats okay for the time being :D
      const daemonState = await readDaemonState();
      const lockHolderPid = readDaemonLockHolderPid();
      const ownership = resolveDaemonStateOwnership({
        recordedPid: daemonState?.pid,
        ownPid: process.pid,
        lockHolderPid,
        isProcessAlive: isPidAlive,
      });
      if (ownership.reason === 'foreign-daemon' || ownership.reason === 'foreign-without-lock') {
        // Whoever wrote the file is not us — say exactly what we saw, so the next
        // person reading this log does not have to correlate timestamps by hand.
        logger.debug(`[DAEMON RUN] daemon.state.json is owned by another process (${ownership.reason})`, {
          recordedPid: daemonState?.pid,
          lockHolderPid,
          ownPid: process.pid,
          startedWithCliVersion: daemonState?.startedWithCliVersion,
          httpPort: daemonState?.httpPort,
          daemonLogPath: daemonState?.daemonLogPath,
        });
      }
      if (ownership.yield) {
        logger.debug('[DAEMON RUN] Somehow a different daemon was started without killing us. We should kill ourselves.')
        requestShutdown('exception', 'A different daemon was started without killing us. We should kill ourselves.')
      } else if (ownership.reason === 'foreign-without-lock') {
        logger.debug('[DAEMON RUN] daemon.state.json was overwritten by a non-daemon process while we hold the daemon lock; reclaiming it on this heartbeat')
      }

      // Heartbeat
      if (handingOffToInstalledBundle) {
        heartbeatRunning = false;
        return;
      }
      try {
        // Recorded on the beat that already exists so the file says whether
        // this daemon can actually reach the server, not merely that its
        // process is alive — see specs/daemon-socket-watchdog/.
        const connection = apiMachine.getConnectionHealth();
        const updatedState: DaemonLocallyPersistedState = {
          pid: process.pid,
          ...(fileState.windowsCandidateId ? { windowsCandidateId: fileState.windowsCandidateId } : {}),
          ...(fileState.windowsProcessIdentity ? { windowsProcessIdentity: fileState.windowsProcessIdentity } : {}),
          httpPort: controlPort,
          startTime: fileState.startTime,
          startedWithCliVersion: packageJson.version,
          lastHeartbeat: new Date().toLocaleString(),
          daemonLogPath: fileState.daemonLogPath,
          state: 'running',
          socketConnected: connection.connected,
          ...(connection.disconnectedForMs === null
            ? {}
            : { socketDisconnectedSeconds: Math.round(connection.disconnectedForMs / 1000) }),
          trackedSessions: serializeTrackedSessions(),
          controlSecret: fileState.controlSecret,
          ...(fileState.identity ? { identity: fileState.identity } : {}),
        };
        writeDaemonState(updatedState);
        if (process.env.DEBUG) {
          logger.debug(`[DAEMON RUN] Health check completed at ${updatedState.lastHeartbeat}`);
        }
      } catch (error) {
        logger.debug('[DAEMON RUN] Failed to write heartbeat', error);
      }

      heartbeatRunning = false;
    }, heartbeatIntervalMs);

    // Setup signal handlers
    const cleanupAndShutdown = async (source: 'happy-app' | 'happy-cli' | 'os-signal' | 'exception', errorMessage?: string) => {
      // Startup fallback must not interrupt authenticated cleanup/storage ACKs.
      shutdownCleanupStarted = true;
      clearTimeout(startupShutdownFallback);
      startupShutdownFallback = undefined;
      // Closes bash admission now, before anything below is awaited; the wait is collected before the socket goes.
      const bashRpcsDrained = drainBashRpcs();
      scriptAutomationTickRunner.pause();
      const scriptWorkerStopped = stopScriptWorker();
      // A ready drain closes its terminals (socket still up, so each says why) and writes its outcome line.
      await restartDrainRuntime?.finalizeReady();
      restartDrainRuntime?.dispose();
      await drainWorktreeOperations();
      logger.debug(`[DAEMON RUN] Starting proper cleanup (source: ${source}, errorMessage: ${errorMessage})...`);
      stopWorkMachineCredential();
      await stopUsageRecovery();
      await checkpointRetentionSchedule.stop();

      stopBrowserTaskReconciliation();
      await stopBrowserAttention();
      await personalBrowserWatch?.stop();

      // Clear health check interval
      if (restartOnStaleVersionAndHeartbeat) {
        clearInterval(restartOnStaleVersionAndHeartbeat);
        logger.debug('[DAEMON RUN] Health check interval cleared');
      }
      stopLogHousekeeping();
      stopPersonalProbes();
      claudeSwapSupervisor.shutdown();
      await scriptWorkerStopped;
      // Closes every open project store. Flips its own closed flag first, so a
      // binding in flight stops resolving before the database goes away.
      await lessonHosts.close().catch((error) => logger.debug(
        `[lesson-host] shutdown: ${(error as Error).message}`,
      ));

      // Update daemon state before shutting down. Best effort and bounded: the server never
      // answers a frozen work machine generation, and the stop must still finish cleanly.
      await Promise.race([
        apiMachine.updateDaemonState((state: DaemonState | null) => ({
          ...state,
          status: 'shutting-down',
          shutdownRequestedAt: Date.now(),
          shutdownSource: source
        })),
        new Promise(resolve => setTimeout(resolve, 3_000).unref()),
      ]);

      // Give time for metadata update to send
      await new Promise(resolve => setTimeout(resolve, 100));

      await channelHost?.stop();
      await bashRpcsDrained;
      apiMachine.shutdown();
      // HR3: SIGTERM/SIGINT and plain stops close the worker terminals; an uncaught exception is a
      // crash and leaves them; `daemon stop --for-restart` keeps what its ready drain kept.
      terminalWorkers.setKeeping(keepsWorkerTerminalsOnExit({ source, readyDrainKeeps: terminalWorkers.isKeeping() }));
      await stopControlServer();
      await terminalWorkers.stop();
      await writeScopeRuntime?.close();
      await standaloneWindows?.owner.close();
      await residentModules?.close();
      await stopBrowserBridge();

      // Preserve state file with stopped status and final session list
      flushDaemonState();
      writeDaemonState({
        ...fileState,
        state: 'stopped',
        stateReason: `Shutdown by ${source}${errorMessage ? ': ' + errorMessage : ''}`,
        lastHeartbeat: new Date().toLocaleString(),
        trackedSessions: serializeTrackedSessions(),
      });

      await stopCaffeinate();
      try {
        await teardownManagedRuntime();
      } finally {
        // Same as the handoff path: the lock file goes even when the managed
        // teardown refused to complete, and the failure still propagates.
        await releaseDaemonLock(daemonLockHandle);
      }

      logger.debug('[DAEMON RUN] Cleanup completed, exiting process');
      process.exit(0);
    };

    const browserAttentionOptions: Parameters<typeof startBrowserAttentionWatcher>[0] = {
      happyHomeDir: configuration.happyHomeDir,
      serverUrl: configuration.serverUrl,
      machineId,
      findSession: (sessionId) => findBrowserAttentionSession(
        sessionId, pidToTrackedSession.values(), sessionIdToFinishedSession, isPidAlive,
      ),
      resumeSession: resumeForBrowserAttention,
      wakesAfterRestart: (session) => session.agentEnvironment?.[BROWSER_CONTINUATION_ENV] === '1',
      holdUntilExit: {
        applies: (session) => session.agentEnvironment?.[BROWSER_CONTINUATION_ENV] === '1',
        held: heldBrowserAttentions,
      },
      isAlive: (pid) => pid > 0 && isPidAlive(pid),
      readToken: async (session) => session.userHomeDir
        ? readStagedTokenFromHomeDir(session.userHomeDir)
        : credentials.token,
      log: (message) => logger.debug(message),
    };
    stopBrowserAttention = startBrowserAttentionWatcher(browserAttentionOptions);
    // The personal runtime may become active later; its attention feed then starts too.
    let stopPersonalAttention: (() => Promise<void>) | undefined;
    const stopBaseAttention = stopBrowserAttention;
    const startPersonalBrowserAttention = (native: NativeBrokerRequestOptions) => {
      void stopPersonalAttention?.();
      const stopPersonal = startBrowserAttentionWatcher({ ...browserAttentionOptions, native });
      stopPersonalAttention = stopPersonal;
      stopBrowserAttention = async () => { await stopBaseAttention(); await stopPersonalAttention?.(); };
    };
    if (personalBrowserNative) startPersonalBrowserAttention(personalBrowserNative);
    onPersonalBrowserActive = startPersonalBrowserAttention;

    logger.debug('[DAEMON RUN] Daemon started successfully, waiting for shutdown request');

    // Wait for shutdown request
    const shutdownRequest = await resolvesWhenShutdownRequested;
    await cleanupAndShutdown(shutdownRequest.source, shutdownRequest.errorMessage);
  } catch (error) {
    const bashRpcsDrained = drainBashRpcs();
    stopWorkMachineCredential();
    await stopUsageRecovery();
    await stopBrowserAttention();
    await standaloneWindows?.owner.close().catch(() => {});
    await residentModules?.close().catch(() => {});
    stopLogHousekeeping();
    stopClaudeSwapSupervisor();
    await stopScriptWorker();
    logger.debug('[DAEMON RUN][FATAL] Failed somewhere unexpectedly - exiting with code 1', error);
    await Promise.all([drainWorktreeOperations(), bashRpcsDrained]);
    process.exit(1);
  }
}
