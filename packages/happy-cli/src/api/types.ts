import { ArtifactChangedSchema, ARTIFACT_PROTOCOL, BotMilestoneMetaSchema, GoalProjectCanvasChangeNoticeSchema, MotionMachineCapabilitySchema, MotionMachineSessionChangeSchema, MotionProjectLinkSchema, ConversationSubmissionStateSchema, PrWatchSnapshotSchema, SessionAutoResumeStatusSchema, SessionMailMetaSchema, StewardAutoAdvanceStatusSchema, TailscaleDirectDaemonSnapshotSchema } from '@slopus/happy-wire';
import type { DelegationGovernanceSnapshotV1, DelegationRole, DelegatedTaskSummary, DelegationSnapshotV2, DelegationBatchesSnapshotV1, WorkflowRunV1 } from '@slopus/happy-wire';
import type { PortableContextDescriptor, PortableContextBoundary, PortableContextAttachmentsRetained, SessionHistoryDependencyEdge } from '@slopus/happy-wire';
import { z } from 'zod'
import type { AsyncQuestionResponse, GoalBoardBinding, GoalBoardSnapshot, StewardBotSessionBinding, Update, UpdateMachineBody, SessionStreamEnvelope } from '@slopus/happy-wire';
import { UsageSchema } from '@/claude/types'
import { AgentUsageSnapshotSchema } from '@/usage/agentUsageTypes'
import type { SandboxConfig } from '@/persistence'

export {
  SessionMessageContentSchema,
  SessionMessageSchema,
  UpdateBodySchema,
  UpdateMachineBodySchema,
  UpdateSchema,
  UpdateSessionBodySchema,
} from '@slopus/happy-wire';
export type {
  SessionMessage,
  SessionMessageContent,
  Update,
  UpdateBody,
  UpdateMachineBody,
  UpdateSessionBody,
} from '@slopus/happy-wire';

/**
 * Permission mode type - includes both Claude and Codex modes
 * Must match MessageMetaSchema.permissionMode enum values
 *
 * Claude modes: default, acceptEdits, bypassPermissions, plan
 * Codex modes: read-only, safe-yolo, yolo
 *
 * When calling Claude SDK, Codex modes are mapped at the SDK boundary:
 * - yolo → bypassPermissions
 * - safe-yolo → default
 * - read-only → default
 */
export type PermissionMode = 'default' | 'acceptEdits' | 'bypassPermissions' | 'plan' | 'read-only' | 'safe-yolo' | 'yolo'

/**
 * Usage data type from Claude
 */
export type Usage = z.infer<typeof UsageSchema>

/**
 * Socket events from server to client
 */
export interface ServerToClientEvents {
  update: (data: Update) => void
  'rpc-request': (data: { method: string, params: string }, callback: (response: string | Uint8Array) => void) => void
  'rpc-registered': (data: { method: string }) => void
  'rpc-unregistered': (data: { method: string }) => void
  'rpc-error': (data: { type: string, error: string }) => void
  ephemeral: (data: { type: 'activity', id: string, active: boolean, activeAt: number, thinking: boolean }) => void
  auth: (data: { success: boolean, user: string }) => void
  error: (data: { message: string }) => void
}


/**
 * Socket events from client to server
 */
export interface ClientToServerEvents {
  'session-stream': (data: SessionStreamEnvelope) => void
  message: (data: { sid: string, message: any }) => void
  'session-alive': (data: {
    sid: string;
    time: number;
    thinking: boolean;
    mode?: 'local' | 'remote';
  }) => void
  'session-end': (data: { sid: string, time: number }) => void,
  'update-metadata': (data: { sid: string, expectedVersion: number, metadata: string, fenceProtocolVersion?: 1,
    clientRequestId?: string,
    timeoutMs?: number,
    conversationSource?: { sessionId: string; seq: number },
    historyDependencies?: SessionHistoryDependencyEdge[],
    requiredDependencySourceIds?: string[] }, cb: (answer: {
    result: 'error'
  } | {
    result: 'version-mismatch'
    version: number,
    metadata: string
  } | {
    result: 'success',
    version: number,
    metadata: string,
    clientRequestId?: string
  }) => void) => void,
  'cancel-update-metadata': (data: { sid: string, clientRequestId: string }) => void,
  'update-state': (data: { sid: string, expectedVersion: number, agentState: string | null }, cb: (answer: {
    result: 'error'
  } | {
    result: 'version-mismatch'
    version: number,
    agentState: string | null
  } | {
    result: 'success',
    version: number,
    agentState: string | null
  }) => void) => void,
  'ping': (callback: () => void) => void
  'rpc-register': (data: { method: string }) => void
  'rpc-unregister': (data: { method: string }) => void
  'rpc-call': (data: { method: string, params: string }, callback: (response: {
    ok: boolean
    result?: string
    error?: string
  }) => void) => void
  'usage-report': (data: {
    key: string
    sessionId: string
    tokens: {
      total: number
      [key: string]: number
    }
    cost: {
      total: number
      [key: string]: number
    }
  }) => void
}

/**
 * Session information
 */
export type Session = {
  id: string,
  seq: number,
  encryptionKey: Uint8Array;
  encryptionVariant: 'legacy' | 'dataKey';
  metadata: Metadata,
  metadataVersion: number,
  agentState: AgentState | null,
  agentStateVersion: number,
}

/**
 * Machine metadata - static information (rarely changes)
 */
export const MachineMetadataSchema = z.object({
  conversationInputDispatch: z.literal(1).optional(),
  delegation: z.literal(1).optional(),
  delegationRoles: z.literal(1).optional(),
  delegationGovernance: z.literal(1).optional(),
  steward: z.literal(1).optional(),
  stewardBots: z.literal(1).optional(),
  stewardBotSkillIsolation: z.literal(1).optional(),
  sessionAutoResume: z.literal(1).optional(),
  prWatch: z.literal(1).optional(),
  workflowRun: z.literal(1).optional(),
  goalAssociations: z.literal(1).optional(),
  motionAssociationCatalog: z.literal(1).optional(),
  scheduledTasks: z.literal(1).optional(),
  scheduledTasksGenericWebhook: z.literal(1).optional(),
  scheduledTasksAntigravity: z.literal(1).optional(),
  motionWorkbench: MotionMachineCapabilitySchema.optional(),
  projectCanvas: z.object({ version: z.number().int().positive(), daemonStartedAt: z.number().int().positive(), previewReceipts: z.literal(true).optional() }).optional(),
  host: z.string(),
  platform: z.string(),
  happyCliVersion: z.string(),
  homeDir: z.string(),
  happyHomeDir: z.string(),
  happyLibDir: z.string(),
  crossAgentContinuation: z.literal(1).optional(),
    magpieModelCatalog: z.literal(1).optional(),
    codexModelCatalog: z.literal(1).optional(),
    antigravityModelCatalog: z.literal(1).optional(),
    antigravityResume: z.literal(1).optional(),
  tailscaleDirect: z.literal(1).optional(),
  machineWorkspaceFiles: z.literal(1).optional(),
  cliAvailability: z.object({
    ask: z.boolean().optional(),
    claude: z.boolean(),
    codex: z.boolean(),
    gemini: z.boolean(),
    opencode: z.boolean(),
    antigravity: z.boolean().optional(),
    openclaw: z.boolean(),
    detectedAt: z.number(),
  }).optional(),
  resumeSupport: z.object({
    rpcAvailable: z.boolean(),
    requiresSameMachine: z.boolean(),
    requiresHappyAgentAuth: z.boolean(),
    happyAgentAuthenticated: z.boolean(),
    detectedAt: z.number(),
  }).optional(),
})

export type MachineMetadata = z.infer<typeof MachineMetadataSchema>

export const CodexUsageTokenTotalsSchema = z.object({
  inputTokens: z.number(),
  cachedInputTokens: z.number(),
  outputTokens: z.number(),
  reasoningOutputTokens: z.number(),
  totalTokens: z.number(),
})

export const CodexUsageDaySchema = CodexUsageTokenTotalsSchema.extend({
  date: z.string(),
  tokenCountEvents: z.number(),
  sessions: z.number(),
  totalOnlyTokens: z.number(),
})

export const CodexUsageSnapshotSchema = z.object({
  source: z.literal('codex-session-jsonl'),
  codexHome: z.string(),
  sessionsDir: z.string(),
  timeZone: z.string(),
  scannedAt: z.number(),
  today: CodexUsageDaySchema.nullable(),
  yesterday: CodexUsageDaySchema.nullable(),
  days: z.array(CodexUsageDaySchema),
  latestEvent: z.object({
    timestamp: z.string(),
    localDate: z.string(),
    lastTokenUsage: CodexUsageTokenTotalsSchema,
    sessionTotalTokenUsage: CodexUsageTokenTotalsSchema.optional(),
    rateLimits: z.object({
      planType: z.string().optional(),
      primary: z.object({
        usedPercent: z.number().optional(),
        windowMinutes: z.number().optional(),
        resetsAt: z.number().optional(),
      }).optional(),
      secondary: z.object({
        usedPercent: z.number().optional(),
        windowMinutes: z.number().optional(),
        resetsAt: z.number().optional(),
      }).optional(),
      rateLimitReachedType: z.string().nullable().optional(),
    }).optional(),
    rateLimitsTimestamp: z.string().optional(),
  }).nullable(),
  warnings: z.array(z.string()),
})

export const CodexAccountUsageSnapshotSchema = z.object({
  profileId: z.string().uuid(),
  usage: CodexUsageSnapshotSchema,
})

/**
 * Daemon state - dynamic runtime information (frequently updated)
 */
export const DaemonStateSchema = z.object({
  status: z.union([
    z.enum(['running', 'shutting-down']),
    z.string() // Forward compatibility
  ]),
  pid: z.number().optional(),
  httpPort: z.number().optional(),
  startedAt: z.number().optional(),
  shutdownRequestedAt: z.number().optional(),
  shutdownSource:
    z.union([
      z.enum(['mobile-app', 'cli', 'os-signal', 'unknown']),
      z.string() // Forward compatibility
    ]).optional(),
  stewardCompletions: z.array(z.string().uuid()).max(32).optional(),
  artifactChanges: z.array(ArtifactChangedSchema).max(64).optional(),
  motionWorkbenchChanges: z.array(MotionMachineSessionChangeSchema).max(32).optional(),
  conversationInputDispatches: z.array(ConversationSubmissionStateSchema).max(200).optional(),
  goalProjectRevision: z.string().optional(),
  goalProjectCanvasChange: z.object({ token: z.string().min(1), change: GoalProjectCanvasChangeNoticeSchema }).strict().optional(),
  codexUsage: CodexUsageSnapshotSchema.optional(),
  codexAccountUsage: z.array(CodexAccountUsageSnapshotSchema).optional(),
  agentUsage: AgentUsageSnapshotSchema.optional(),
  tailscaleDirect: TailscaleDirectDaemonSnapshotSchema.optional(),
  sessionAutoResume: z.record(z.string(), SessionAutoResumeStatusSchema).optional(),
  prWatches: z.record(z.string(), PrWatchSnapshotSchema).optional(),
  stewardAutoAdvance: z.record(z.string(), StewardAutoAdvanceStatusSchema).optional(),
})

export type DaemonState = z.infer<typeof DaemonStateSchema>

export type Machine = {
  id: string,
  encryptionKey: Uint8Array;
  encryptionVariant: 'legacy' | 'dataKey';
  metadata: MachineMetadata,
  metadataVersion: number,
  daemonState: DaemonState | null,
  daemonStateVersion: number,
}

/**
 * Message metadata schema
 */
export const MessageMetaSchema = z.object({
  delegation: z.object({ taskId: z.string().min(1), parentSessionId: z.string().min(1), requestId: z.string().min(1), version: z.number().int().positive(), nonce: z.string().min(1) }).strict().optional(),
  expectedPortableContext: z.object({ snapshotId: z.string().uuid(), sha256: z.string().regex(/^[a-f0-9]{64}$/) }).strict().optional(),
  scheduledRun: z.object({ taskId: z.string().uuid(), runId: z.string().uuid(), claimId: z.string().uuid(), notificationPolicy: z.enum(['all', 'important', 'none']), workerInstanceId: z.string().min(1).max(128).optional() }).strict().optional(),
  sessionMail: SessionMailMetaSchema.optional(),
  botMilestone: BotMilestoneMetaSchema.optional(),
  sentFrom: z.string().optional(), // Source identifier
  displayText: z.string().optional(), // Human-friendly display text shown in clients instead of raw model envelope
  permissionMode: z.enum(['default', 'acceptEdits', 'bypassPermissions', 'plan', 'read-only', 'safe-yolo', 'yolo']).optional(), // Permission mode for this message
  permissionModeExplicit: z.boolean().optional(), // True when the user selected a per-session mode
  model: z.string().nullable().optional(), // Model name for this message (null = reset)
  effort: z.string().nullable().optional(), // Reasoning / thinking effort for this message (null = reset)
  fast: z.boolean().optional(), // Codex Fast service tier for this message
  fallbackModel: z.string().nullable().optional(), // Fallback model for this message (null = reset)
  customSystemPrompt: z.string().nullable().optional(), // Custom system prompt for this message (null = reset)
  appendSystemPrompt: z.string().nullable().optional(), // Append to system prompt for this message (null = reset)
  allowedTools: z.array(z.string()).nullable().optional(), // Allowed tools for this message (null = reset)
  disallowedTools: z.array(z.string()).nullable().optional(), // Disallowed tools for this message (null = reset)
  editedFromMessageId: z.string().optional() // User message superseded by this edited resend
})

export type MessageMeta = z.infer<typeof MessageMetaSchema>

/**
 * API response types
 */
export const CreateSessionResponseSchema = z.object({
  session: z.object({
    id: z.string(),
    tag: z.string(),
    seq: z.number(),
    createdAt: z.number(),
    updatedAt: z.number(),
    metadata: z.string(),
    metadataVersion: z.number(),
    agentState: z.string().nullable(),
    agentStateVersion: z.number()
  })
})

export type CreateSessionResponse = z.infer<typeof CreateSessionResponseSchema>

export const UserMessageSchema = z.object({
  role: z.literal('user'),
  content: z.object({
    type: z.literal('text'),
    text: z.string()
  }),
  localId: z.string().optional(), // Trusted relay message id, assigned by the receive path
  localKey: z.string().optional(), // Mobile messages include this
  meta: MessageMetaSchema.optional()
})

export type UserMessage = z.infer<typeof UserMessageSchema>

/**
 * File event message — sent by the app as a session envelope before the text message.
 * Contains a ref pointing to the encrypted blob on the server.
 */
export const FileEventMessageSchema = z.object({
  role: z.literal('session'),
  content: z.object({
    type: z.literal('session'),
    data: z.object({
      id: z.string(),
      time: z.number(),
      role: z.literal('user'),
      ev: z.object({
        t: z.literal('file'),
        ref: z.string(),
        name: z.string(),
        size: z.number(),
        mimeType: z.string().optional(),
        // 附件语义类型；缺省视为 'image'（兼容历史 file event）。
        kind: z.enum(['image', 'audio', 'video', 'file']).optional(),
        // 是否 E2E 加密；缺省视为 true。音视频走明文流式直传 OSS 发 false，
        // 终端据此跳过解密、走 streamAttachmentToDisk 流式落盘。
        encrypted: z.boolean().optional(),
        source: z.enum(['user', 'generated', 'browser_step']).optional(),
        browserStep: z.object({
          label: z.string().min(1),
          runId: z.string().trim().min(1).max(128).optional(),
          skillName: z.enum(['ego-browser', 'ego-ops']).optional(),
        }).optional(),
        prompt: z.string().optional(),
        batchId: z.string().optional(),
        localPath: z.string().optional(),
        motionPhoto: z.object({
          videoOffset: z.number().int().nonnegative(),
          videoLength: z.number().int().positive(),
          mimeType: z.literal('video/mp4'),
        }).optional(),
        image: z.object({
          width: z.number(),
          height: z.number(),
          // Optional — native iOS picker has no Canvas to compute thumbhash.
          // App-side schema relaxed this in the same commit; keeping CLI in
          // sync so the file event isn't silently rejected by Zod and the
          // attachment never reaches Claude.
          thumbhash: z.string().optional(),
        }).optional(),
      }),
    }),
  }),
})

export type FileEventMessage = z.infer<typeof FileEventMessageSchema>

export const AgentMessageSchema = z.object({
  role: z.literal('agent'),
  content: z.object({
    type: z.literal('output'),
    data: z.any()
  }),
  meta: MessageMetaSchema.optional()
})

export type AgentMessage = z.infer<typeof AgentMessageSchema>

export const MessageContentSchema = z.union([UserMessageSchema, AgentMessageSchema])

export type MessageContent = z.infer<typeof MessageContentSchema>

export type Metadata = {
  portableContextProtocol?: 1;
  portableContextCompression?: { gzip: true; hostPid: number };
  portableContextAttachmentStorage?: { version: 1; hostPid: number };
  portableContext?: PortableContextDescriptor;
  portableContextAttachmentsRetained?: PortableContextAttachmentsRetained;
  portableContextBoundary?: PortableContextBoundary;
  continuationContext?: string;
  continuationOfSessionId?: string;
  conversationRootSessionId?: string;
  conversationActiveSessionId?: string;
  conversationSwitch?: { id: string; sourceSessionId: string; targetSessionId?: string };
  conversationDeletePlan?: { sessionIds: string[]; completedSessionIds: string[]; activeSessionId: string };
  delegationProtocol?: 1;
  delegationRoles?: Array<DelegationRole & { model: string }>;
  delegatedTasks?: Array<DelegatedTaskSummary & { roleId: string; model: string }>;
  delegationV2?: DelegationSnapshotV2;
  delegationGovernanceV1?: DelegationGovernanceSnapshotV1;
  delegationBatchesV1?: DelegationBatchesSnapshotV1;
  workflowRunV1?: WorkflowRunV1;
  delegatedTask?: { taskId: string; parentSessionId: string };
  delegatedReadOnly?: boolean;
  codexAsyncQuestionResponses?: Record<string, AsyncQuestionResponse>;
  goalBoard?: GoalBoardBinding;
  stewardBot?: StewardBotSessionBinding;
  goalAssociationRevision?: number;
  goalAssociationSuppressed?: boolean;
  goalBoardSnapshot?: GoalBoardSnapshot;
  motionWorkbenchChanges?: Array<{ bindingId: string; sequence: number }>;
  motionProjectLinks?: Array<z.infer<typeof MotionProjectLinkSchema>>;
  goalBoardTaskSessions?: Record<string, string>;
  application?: { appId: string; bindingId: string };
  /**
   * ACP session config option value (normalized for UI metadata consumers).
   */
  // `code` = protocol value ID, `value` = human label
  models?: Array<{ code: string; value: string; description?: string | null; isDefault?: boolean; supportedEffortLevels?: string[]; serviceTiers?: Array<{ id: string; name: string; description?: string | null }> }>,
  modelsUpdatedAt?: number,
  codexMagpieConnection?: boolean,
  currentModelCode?: string,
  operatingModes?: Array<{ code: string; value: string; description?: string | null }>,
  currentOperatingModeCode?: string,
  acpPermissionMode?: 'default' | 'bypassPermissions',
  antigravitySessionId?: string,
  antigravityEphemeral?: boolean,
  antigravityScheduledPermission?: 'read-only' | 'default' | 'yolo',
  /** Observed scheduled policy, never authority for a later interactive message. */
  acpScheduledPermissionMode?: 'read-only' | 'default' | 'bypassPermissions',
  thoughtLevels?: Array<{ code: string; value: string; description?: string | null }>,
  currentThoughtLevelCode?: string,
  path: string,
  host: string,
  version?: string,
  name?: string,
  os?: string,
  summary?: {
    text: string,
    updatedAt: number
  },
  capabilities?: {
    conversationNativeResume?: 1
    delegation?: 1
    delegationRoutes?: 1
    delegationGovernance?: 1
    acpPermissionPolicy?: boolean
    regenerateTitle?: boolean
    codexCredentialRecovery?: boolean
    artifactLeases?: 1 | typeof ARTIFACT_PROTOCOL
    steer?: boolean
    codexSteer?: boolean
    codexAsyncQuestions?: boolean
    codexModelCatalogRefresh?: boolean
    claudeModelCatalogRefresh?: boolean
    composerPrediction?: boolean
  },
  machineId?: string,
  claudeSessionId?: string, // Claude Code session ID
  claudeModelConnectionKey?: string,
  codexThreadId?: string, // Codex app-server thread ID
  codexAccountProfileId?: string,
  codexAccountCredentialVersion?: number,
  /** Last Codex turn mirrored into this Paws session, used for reconnect catch-up. */
  codexSyncCursor?: {
    threadId: string
    turnId: string
  },
  /** Durable marker for an acknowledged, idempotent Codex history replay. */
  codexHistoryReplay?: {
    threadId: string
    startedAt: number
  },
  /** Opaque key used to recognize this Paws session's user turns in a shared Codex Thread. */
  codexPawsOriginToken?: string,
  tools?: string[],
  slashCommands?: string[],
  mcpServers?: Array<{ name: string; status: string }>,
  skills?: string[],
  homeDir: string,
  happyHomeDir: string,
  happyLibDir: string,
  happyToolsDir: string,
  startedFromDaemon?: boolean,
  hostPid?: number,
  startedBy?: 'daemon' | 'terminal',
  // Lifecycle state management
  lifecycleState?: 'running' | 'archiveRequested' | 'archived' | string,
  lifecycleStateSince?: number,
  archivedBy?: string,
  archiveReason?: string,
  flavor?: string
  sandbox?: SandboxConfig | null
  dangerouslySkipPermissions?: boolean | null
  /** Lineage for sessions created via the fork / duplicate flow. */
  crossAgentRequestId?: string
  crossAgentSourceAgent?: 'claude' | 'codex'
  parentSessionId?: string
  forkedFromMessageId?: string
  /** True only for daemon-spawned linked child sessions (start_session), distinguishing them from user forks. */
  linkedChildSession?: boolean
};

export type AcpPermissionOption = {
  id: string;
  name: string;
  kind: 'allow_once' | 'allow_always' | 'reject_once' | 'reject_always';
};

export type DelegationHandoff = { taskId: string; version: number; received: boolean };
export type DelegationBatchHandoff = { batchId: string; revision: number; received: boolean };

export type AgentState = {
  /** Claude execution before its first protocol output; absent on older workers. */
  claudeThinking?: boolean
  controlledByUser?: boolean | null | undefined
  queuedMessages?: number
  delegationHandoffs?: DelegationHandoff[]
  delegationBatchHandoffs?: DelegationBatchHandoff[]
  /** Marker distinguishing batch-aware workers from pre-upgrade legacy delegationHandoffs. */
  delegationHandoffsVersion?: 2
  /** Bounded unmatched session-mail IDs consumed by paired root turns before metadata catches up. */
  delegationConsumedMailIds?: string[]
  turnStatus?: {
    status: 'running' | 'completed' | 'failed' | 'cancelled'
    updatedAt: number
    turnId?: string
  }
  requests?: {
    [id: string]: {
      tool: string,
      arguments: any,
      createdAt: number,
      permissionOptions?: AcpPermissionOption[]
    }
  }
  completedRequests?: {
    [id: string]: {
      tool: string,
      arguments: any,
      createdAt: number,
      completedAt: number,
      status: 'canceled' | 'denied' | 'approved',
      reason?: string,
      mode?: PermissionMode,
      decision?: 'approved' | 'approved_for_session' | 'denied' | 'abort',
      allowTools?: string[]
      permissionOptions?: AcpPermissionOption[]
      optionId?: string
    }
  }
}
