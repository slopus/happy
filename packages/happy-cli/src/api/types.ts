export type SetupTokenRotationState = 'switching' | 'switched' | 'exhausted' | 'apply-required' | 'forbidden' | 'unsupported' | 'retrying' | 'retry-expired' | 'failed' | 'resume-rebound' | 'unassigned';
import type { RpcRequest, RpcResponseCallback } from './rpc/types';
import { z } from 'zod'
import type { OrgRequirementsAgentState, ProviderUsageEventV1, Update, UpdateMachineBody } from '@slopus/happy-wire';
import { authenticatedEnvelopesCapabilitySchema, companyKeyReseedCapabilitySchema, OrgRequirementsCapabilitySchema, projectPurgeCapabilitySchema, rpcBindingCapabilitySchema, sealedSpawnEnvCapabilitySchema, terminalBindingCapabilitySchema, viewerChannelCapabilitySchema, workspaceSyncCapabilitySchema, worktreeOpsCapabilitySchema, type RpcBindingCapability } from '@slopus/happy-wire';
import { UsageSchema } from '@/claude/types'
import { DifficultyRoutingCapabilitySchema, DifficultyRoutingIntentSchema } from '@/difficultyRouting'
import type { SandboxConfig } from '@/persistence'
import type { SessionSource } from '@/utils/sessionSource'
import type { PermissionPolicyMeta } from '@/toolPolicy/policyGate'
import type { PermissionResolution } from '@/utils/permissionResolution'
import type { ToolPolicyAuditRecord } from '@/toolPolicy/audit'
import { AutonomousQualityGateCapabilityAdvertisementSchema } from './autonomousQualityGateProtocol'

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
  // `callback` is optional because socket.io does not guarantee an ack on
  // every delivered packet — see createRpcRequestListener.
  'rpc-request': (data: RpcRequest, callback?: RpcResponseCallback) => void
  'rpc-registered': (data: { method: string }) => void
  'rpc-unregistered': (data: { method: string }) => void
  'rpc-error': (data: { type: string, error: string }) => void
  ephemeral: (data: { type: 'activity', id: string, active: boolean, activeAt: number, thinking: boolean, reason?: 'session-socket-disconnected' | 'archived' }) => void
  auth: (data: { success: boolean, user: string }) => void
  error: (data: { message: string }) => void
}


/**
 * Socket events from client to server
 */
export interface ClientToServerEvents {
  message: (data: { sid: string, message: any }) => void
  'session-alive': (data: {
    sid: string;
    time: number;
    thinking: boolean;
    mode?: 'local' | 'remote';
  }) => void
  'session-end': (data: { sid: string, time: number }) => void,
  'update-metadata': (data: { sid: string, expectedVersion: number, metadata: string }, cb: (answer: {
    result: 'error'
  } | {
    result: 'version-mismatch'
    version: number,
    metadata: string
  } | {
    result: 'success',
    version: number,
    metadata: string
  }) => void) => void,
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
  /** Answered `{ success: true }` once stored, `{ success: false, error }` otherwise (happy-server usageHandler). */
  'provider-usage-report': (data: ProviderUsageEventV1, callback: (response: unknown) => void) => void
  /** Volatile token-level preview frame; `data` is session-key encrypted. */
  'session-stream': (data: { sid: string; time: number; data: string }) => void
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
  host: z.string(),
  platform: z.string(),
  happyCliVersion: z.string(),
  homeDir: z.string(),
  happyHomeDir: z.string(),
  happyLibDir: z.string(),
  cliAvailability: z.object({
    claude: z.boolean(),
    codex: z.boolean(),
    gemini: z.boolean(),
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
  /** Scheduled automations RPC(automation-upsert/remove/list) 지원 여부 광고. */
  automationSupport: z.object({
    rpcAvailable: z.boolean(),
    serverBacked: z.boolean().optional(),
    keyVersion: z.number().int().min(1).optional(),
    sessionFollowup: z.literal(true).optional(),
    conversation: z.literal(true).optional(),
    protocolVersion: z.number().int().min(1).optional(),
    contextIsolationVersion: z.union([z.literal(0), z.literal(1)]).optional(),
    /** false: 스크립트 조건·GitHub 트리거처럼 Job 밖 명령이 필요한 자동화는 실행하지 않는다(Windows 정식 빌드). */
    hostCommands: z.boolean().optional(),
    /**
     * Saycode specs/_archive/desktop-schedule-kinds — prompt schedule kinds this daemon computes. Absent means
     * interval/daily only. Plain strings so a newer daemon's kind never makes an older client drop the field.
     */
    scheduleKinds: z.array(z.string().max(40)).max(20).optional(),
    /**
     * Saycode specs/_archive/automation-result-delivery — this daemon reads `payload.delivery` and asks its
     * channel host to send results and failure alerts. Whether the host can is `channelHost.deliver`.
     */
    delivery: z.literal(1).optional(),
    /** Saycode specs/automation-result-delivery-shared-pc R6 — each request names the run principal Studio judged. */
    deliveryPrincipal: z.literal(1).optional(),
    /**
     * aplus-dev-studio specs/scheduled-missed-run-policy R14 — this daemon reads `payload.missedRunPolicy` and its
     * server accepts late catch-up claims. Without it Desktop hides the per-schedule missed-run choice.
     */
    missedRunPolicy: z.literal(1).optional(),
    /** aplus-dev-studio specs/e2ee-machine-control-boundary R12/R15 — seal with this sender, to this key. */
    authenticatedEnvelopes: authenticatedEnvelopesCapabilitySchema.optional(),
    /** Why this machine does or does not run script automations. Enums and a short fingerprint only (specs/script-runtime-readiness). */
    scriptRuntime: z.object({
      state: z.enum(['ready', 'unavailable', 'disabled']),
      // Plain string so a newer daemon's code never makes an older client drop the whole field.
      code: z.string().max(40).optional(),
      checkedAt: z.number(),
      imageSource: z.enum(['env', 'release']).optional(),
      imageFingerprint: z.string().regex(/^[a-f0-9]{12}$/).optional(),
    }).optional(),
  }).optional(),
  /**
   * External messenger channel support (Saycode specs/desktop-messenger-channels).
   *
   * Advertised so Desktop can refuse to relay a channel message to a daemon that predates the
   * handling. An older daemon ignores `meta.channelOrigin` entirely, which means it would read a
   * channel `/clear` as session control and clear the queue, and would apply the AX
   * plan→acceptEdits promotion to an external turn — the two things the field exists to prevent.
   * Its absence is therefore *not* "probably fine": it is the unsafe case, and Desktop fails
   * closed on it.
   *
   * `engines` lists the agents whose loops actually honour the field and correlate a reply to the
   * request. It is deliberately explicit rather than "all of them": an engine that has not been
   * wired yet would otherwise look supported and answer with the wrong turn.
   */
  channelSupport: z.object({
    protocolVersion: z.literal(1),
    engines: z.array(z.enum(['claude', 'codex', 'gemini', 'openclaw', 'opencode', 'grok'])),
    /**
     * One-shot permission approval from a messenger.
     *
     * A **separate axis** from `engines`, which only says the loop honours `meta.channelOrigin`
     * and correlates a reply to the request. Answering a prompt needs more than that: the prompt
     * must be bound to its turn as it is raised, published without its arguments, consumed
     * atomically, and withdrawn on every path it leaves by. A daemon can do the first and none of
     * the rest.
     *
     * Its own `protocolVersion` for the same reason `channelSupport` has one: the approval event
     * shape can move without the channel transport moving. Not derived, not defaulted — absence
     * means the daemon cannot do it, and a caller that offers the button anyway offers one whose
     * answers are always refused. `engines` is a claim about each engine's loop, not the build.
     */
    approvals: z.object({
      protocolVersion: z.literal(1),
      engines: z.array(z.enum(['claude', 'codex', 'gemini', 'openclaw', 'opencode', 'grok'])),
    }).optional(),
  }).optional(),
  /**
   * The daemon channel host (Saycode specs/happy-cli-channel-host, R16).
   *
   * Present only while the host child is running and has said `ready`: custody of its credentials
   * works and its key is loaded. Removed when the child dies or reports itself unavailable, so a
   * Desktop that assigned a connection here sees the loss instead of trusting a stale copy.
   * `hostKey` is the host's own box public key that Desktop seals credential envelopes to.
   */
  channelHost: z.object({
    protocolVersion: z.literal(1),
    custody: z.literal('available'),
    isolation: z.enum(['available', 'unavailable']),
    providers: z.array(z.string()),
    hostKey: z.string(),
    fingerprint: z.string(),
    /** The host can send a scheduled run's result to a paired conversation (Saycode specs/_archive/automation-result-delivery). */
    deliver: z.literal(1).optional(),
    /**
     * Saycode specs/automation-result-delivery-shared-pc R6 — on a shared or dedicated PC the host sends a run's result
     * only to the person the run's principal is, and says whom it serves (`boundUserId`, a Studio user id) once bound.
     */
    deliverPrincipal: z.literal(1).optional(),
    boundUserId: z.string().min(1).max(200).optional(),
  }).optional(),
  autonomousQualityGateSupport: AutonomousQualityGateCapabilityAdvertisementSchema.optional(),
  additionalDirectories: z.object({
    version: z.literal(1),
    maxDirectories: z.literal(8),
    agents: z.tuple([z.literal('claude'), z.literal('codex')]),
    access: z.literal('read-write'),
  }).optional(),
  difficultyRouting: DifficultyRoutingCapabilitySchema.optional(),
  /**
   * 이 daemon 이 spawn param `aiAuthSelection` 을 이해한다고 광고한다.
   *
   * `spawn-happy-session` 은 파라미터를 구조분해만 하므로 구형 daemon 은 선택을
   * 조용히 버린다. 클라이언트는 이 필드를 보고 나서만 선택을 보낸다. 버전을 두는
   * 이유는 필드 유무만으로는 "어느 선택 종류까지 아는가" 를 말할 수 없기 때문이다.
   */
  aiAuthSelection: z.object({ version: z.literal(1) }).optional(),
  /**
   * aplus-dev-studio specs/cross-machine-agent-delegation R11 — `agent-delegation:*` RPCs and the
   * delegation lane are served. Desktop offers the link switch only for a machine that says so.
   */
  agentDelegation: z.object({ version: z.literal(1) }).optional(),
  /**
   * aplus specs/org-agent-plan §6.3-1 — `spawn-happy-session` accepts `agentPlan: { grantEnvelope }` for Codex.
   * A separate field rather than a v2 of `aiAuthSelection`, which clients support at exactly version 1.
   * Windows daemons do not publish it (§6.3-5).
   */
  agentPlan: z.object({ version: z.literal(1), claude: z.literal(1).optional(), claudeModels:z.array(z.string().min(1).max(200)).max(100).optional(), codexModels: z.array(z.string().min(1).max(200)).max(100).optional() }).optional(),
  /**
   * aplus-dev-studio specs/agent-app-api — `spawn-happy-session` accepts `returnSessionKey` and answers with the
   * session's key. Absent on an older daemon (which drops the field) and on a strict machine (which refuses it).
   */
  spawnSessionKey: z.object({ version: z.literal(1) }).optional(),
  /**
   * aplus-dev-studio specs/agent-app-api T5 — `spawn-happy-session` accepts `appProfile` for a run-once Claude session.
   * Absent on an older daemon, which would drop the field and run the session unrestricted.
   */
  appProfile: z.object({ version: z.literal(1) }).optional(),
  /**
   * aplus-dev-studio specs/agent-app-session-prewarm — `spawn-happy-session` accepts `appWarm` beside `appProfile`
   * (a run-once app session started without a prompt) and the machine RPC `app-warm-turn` hands it its turn's
   * end-user MCP caller grant. Absent on an older daemon, which would refuse the spawn.
   */
  appWarm: z.object({ version: z.literal(1) }).optional(),
  /**
   * Saycode specs/claude-cli-benchmark-followups R2 — `spawn-happy-session` accepts `outputFormat`
   * for these agents. Absent on an older daemon, which would drop the field and run the session
   * without it, so a client must not send one. `agents` is a plain string array so a newer value
   * never makes an older client drop the whole field.
   */
  structuredOutput: z.object({
    version: z.literal(1),
    agents: z.array(z.string()),
    maxSchemaBytes: z.number().int().positive(),
  }).optional(),
  /**
   * 이 daemon 의 `writeFile` 이 `attemptId` 재전송을 같은 답으로 처리한다고 광고한다
   * (aplus-dev-studio specs/claude-cli-benchmark-followups R5). 구형 daemon 은 필드를 무시하므로
   * 클라이언트는 이 필드를 보고 나서만 `attemptId` 를 보낸다.
   */
  writeFileAttempt: z.object({ version: z.literal(1) }).optional(),
  /** This daemon serves `listFilesPage` (aplus-dev-studio specs/remote-file-list-pages). */
  listFilesPage: z.object({ version: z.literal(1) }).optional(),
  /** This daemon serves the fixed status reads of daemon/fixedReadRpcsCapability (aplus-dev-studio specs/work-machine-migration). */
  fixedReadRpcs: z.object({ version: z.literal(1), personalAiPolicy: z.literal(1).optional() }).optional(),
  /**
   * Availability hint for newly launched Claude sessions. Detached sessions can outlive daemon
   * upgrades: clients must check the target session's runtimeCapabilities.permissionGrants before
   * offering a prefix grant. This machine marker alone never authorizes one.
   */
  permissionGrants: z.object({ bashPrefixMatcher: z.literal('plain-v1') }).optional(),
  /** Profile-based no-shell execution negotiated by Desktop extensions. */
  machineRun: z.object({
    protocolVersion: z.literal(1),
    supported: z.boolean(),
    shell: z.literal(false),
    stdin: z.literal('none'),
    maxTimeoutMs: z.number().int().positive(),
    maxOutputLimitBytes: z.number().int().positive(),
  }).optional(),
  /** Current tracked-child presence via encrypted machine RPC (BYOS only). */
  daemonSessionState: z.object({ version: z.literal(1) }).optional(),
  /**
   * aplus-dev-studio specs/agent-tool-policy — this daemon decides `mcp__*` calls before they run.
   * `enforcement` names the adapters in force (I1b adds `cua-proxy`, `codex-bridge`; T22b `grant-control`); a plain string
   * array so a newer daemon's value never makes an older client drop the field. Absent: no policy
   * (older daemon, or `HAPPY_TOOL_POLICY=off`) — Desktop must not claim rules are enforced.
   * `policyVersion`: the table this daemon decides by, so Desktop stops labelling tools from its own
   * PC's table when they differ (aplus-dev-studio-desktop #2272).
   */
  toolPolicy: z.object({ version: z.literal(1), enforcement: z.array(z.string()), policyVersion: z.string().optional() }).optional(),
  /**
   * aplus-dev-studio-desktop specs/codexcli-org-requirements — what this runtime enforces of an organization's
   * requirements. Absent: an older daemon or `HAPPY_ORG_REQUIREMENTS=off`; Desktop must not claim enforcement (R24).
   */
  orgRequirements: OrgRequirementsCapabilitySchema.optional(),
  /** aplus-dev-studio specs/e2ee-machine-control-boundary R18 — reads bound machine-scope requests (BYOS only). */
  rpcBinding: rpcBindingCapabilitySchema.optional(),
  /** aplus-dev-studio specs/e2ee-machine-control-boundary 4b-3 — runs `spawn-with-sealed-env`. */
  sealedSpawnEnv: sealedSpawnEnvCapabilitySchema.optional(),
  /** aplus-dev-studio specs/e2ee-machine-control-boundary 4b-3 worktree — runs `worktree:*` and signs the results. */
  worktreeOps: worktreeOpsCapabilitySchema.optional(),
  /** aplus-dev-studio strict-followup-plan F1 — runs `worktree:purge-project` (cleanup after a project delete). */
  projectPurge: projectPurgeCapabilitySchema.optional(),
  /** aplus-dev-studio workspace-sync-strict-design.md (F6) — runs `workspace:*` (code save, pull, clone) and signs the results. */
  workspaceSync: workspaceSyncCapabilitySchema.optional(),
  /** aplus specs/e2ee-machine-control-boundary F8: `datakey:reseed`, strict machines with an org pin only. */
  companyKeyReseed: companyKeyReseedCapabilitySchema.optional(),
  /** aplus terminal-binding-strict-design §4-7: opens remote terminals with their own key (contract v2), dataKey BYOS only. */
  terminalBinding: terminalBindingCapabilitySchema.optional(),
  browserViewerChannel: viewerChannelCapabilitySchema.optional(),
  /**
   * Agent Browser execution machine. protocol 2: spawns accept `browserAttestation` (a session-user
   * attestation). Studio sends one only when this is reported, and treats the machine by `tenancyMode`.
   */
  agentBrowser: z.object({ desktopLogin: z.literal(1).optional(), profileId: z.string().min(1).max(256).optional(), protocol: z.number().int().positive(), tenancyMode: z.enum(['dedicated', 'shared']), hostMode: z.enum(['browser-only', 'dedicated-host']).optional(), sealedConsole: z.literal(1).optional(), pageViewUnavailable: z.literal(1).optional(), sharedPageView: z.literal(1).optional(), dedicatedPageView: z.literal(1).optional() }).optional(),
})

export type MachineMetadata = z.infer<typeof MachineMetadataSchema>

export const DaemonRestartLifecycleSchema = z.object({
  state: z.union([z.enum(['running', 'draining']), z.string()]),
  intent: z.union([z.enum(['restart', 'stop']), z.string()]).optional(),
  reason: z.string().optional(),
  inTurnCount: z.number().int().min(0).optional(),
  openTerminalCount: z.number().int().min(0).optional(),
  busyTerminalCount: z.number().int().min(0).optional(),
  /** Epoch ms the drain ends at the latest. */
  deadlineAt: z.number().optional(),
  /**
   * aplus terminal-survive-runner-restart HR3 — whether this drain leaves the terminal-worker
   * terminals running, and why not. Only from a daemon that advertises `terminalSurvival`.
   */
  terminals: z.union([z.enum(['keep', 'close']), z.string()]).optional(),
  terminalsCloseReason: z.string().optional(),
  /** Bundle replaced on disk, waiting for a quiet moment (admission still open). */
  pendingHandoff: z.object({
    detectedAt: z.number(),
    busyTerminalCount: z.number().int().min(0),
    /** 24 h terminal cap reached: Desktop may offer "지금 교대" (`restart-drain:force-handoff`). */
    forceAvailable: z.boolean(),
  }).optional(),
})

export type DaemonRestartLifecycle = z.infer<typeof DaemonRestartLifecycleSchema>

export const TerminalSurvivalStateSchema = z.object({
  version: z.number().int(),
  workers: z.object({ current: z.number().int().min(0), draining: z.number().int().min(0) }),
  workerVersion: z.string().optional(),
  lastAdoption: z.object({
    at: z.number(),
    adopted: z.number().int().min(0),
    closed: z.number().int().min(0),
    reaped: z.number().int().min(0),
    failed: z.number().int().min(0),
  }).optional(),
})

const scodeRelayPath = z.string().min(1).max(4096)

/**
 * aplus-dev-studio-desktop specs/terminal-remote-work-pc — a `happy scode` request waiting for the person's Desktop.
 * The Desktop owns this contract (`src/domain/terminalBrokerRelay.ts` there); `request` is its local broker request v1
 * and `inspection` what its folder check reads (`inspectExternalMcpFolder`), taken on this PC.
 */
export const ScodeRelayRequestSchema = z.object({
  v: z.literal(1),
  id: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/),
  createdAt: z.number().int().nonnegative(),
  expiresAt: z.number().int().nonnegative(),
  request: z.discriminatedUnion('type', [
    z.object({
      v: z.literal(1), type: z.literal('open'), agent: z.enum(['claude', 'codex']), cwd: scodeRelayPath,
      prompt: z.string().min(1).max(8000).optional(), terminal: z.object({ program: z.string().max(64).nullable() }).strict(),
    }).strict(),
    z.object({
      v: z.literal(1), type: z.literal('resume'), sessionId: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
      terminal: z.object({ program: z.string().max(64).nullable() }).strict(),
    }).strict(),
  ]),
  inspection: z.object({
    realPath: scodeRelayPath.nullable(),
    homeDirs: z.array(scodeRelayPath).max(4),
    repository: z.object({ toplevel: scodeRelayPath, commonDir: scodeRelayPath }).strict().nullable(),
  }).strict().optional(),
}).strict()

export type ScodeRelayRequest = z.infer<typeof ScodeRelayRequestSchema>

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
  /** Process-local X25519 public key used only for MCP caller grant envelopes. */
  mcpCallerGrantPublicKey: z.string().optional(),
  activity: z.object({
    activeSessionCount: z.number().int().min(0),
    activeAutomationCount: z.number().int().min(0),
    /** aplus codexcli-daemon-restart-drain — sessions with a turn in flight. Absent on older daemons. */
    inTurnCount: z.number().int().min(0).optional(),
    reportedAt: z.number(),
  }).optional(),
  /**
   * aplus specs/codexcli-daemon-restart-drain R6·R22·R25 — restart drain and pending bundle handoff.
   * A separate object rather than a wider `status`: machine metadata `daemonLastKnownStatus` is a
   * strict enum, so a `draining` status mirrored there would break older metadata parsers.
   * Declared here because this schema strips unknown keys.
   */
  lifecycle: DaemonRestartLifecycleSchema.optional(),
  /**
   * aplus terminal-survive-runner-restart HR4·HR10 — this daemon keeps terminals in terminal workers
   * across a restart, and how those workers stand (counts only). Absent when workers are off.
   */
  terminalSurvival: TerminalSurvivalStateSchema.optional(),
  /**
   * aplus-dev-studio-desktop extension-session-and-worktree-hooks — `spawn-happy-session` and
   * `resume-happy-session` take `launchMcpServers` and answer `launchMcpDropped`. Desktop sends the
   * field only when this is present. A property of the running code, so part of the process state.
   */
  launchMcpServers: z.literal(1).optional(),
  /**
   * aplus-dev-studio-desktop specs/terminal-remote-work-pc — `happy scode` requests waiting for the person's Desktop,
   * which answers over the `scode-relay` machine RPC. Present (possibly empty) only on a daemon that serves it.
   */
  scodeRequests: z.array(ScodeRelayRequestSchema).max(4).optional(),
  /**
   * aplus-dev-studio-desktop specs/approved-folder-roots R15 — the person's Desktop elsewhere may browse, approve, list
   * and revoke folders outside home here (`approved-folders:remote-v1`). Present only on a daemon that registered it.
   */
  remoteFolderApproval: z.literal(1).optional(),
  /**
   * aplus-dev-studio-desktop specs/terminal-native-agent R10 — `resume-happy-session` takes `terminalAttach`: the resumed
   * runner lends its native screen to `scode resume`. An older daemon drops the field and resumes without a screen.
   */
  terminalAttachResume: z.literal(1).optional(),
  iosSimulatorAccess: z.union([z.literal(1), z.string().regex(/^(?:vm|mac|shared):/).max(512)]).optional(),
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
  codexSkillRef: z.unknown().optional(),
  codexSkillLocalPermit: z.unknown().optional(),
  setupTokenCapacityActor: z.unknown().optional(),
  // This turn must not run on this PC's own Claude login when its organization account is gone (Saycode Desktop
  // specs/org-revoked-personal-continuation R5): the person did not connect a personal Claude on that computer.
  // .catch(): a sender that set it meant to refuse, so a value we cannot read refuses too.
  personalClaudeBlocked: z.boolean().optional().catch(true),
  // Retain malformed/unknown versions for explicit rejection; never strip into ordinary input.
  hubPrompt: z.unknown().optional(),
  desktopInputMode: z.unknown().optional(),
  sentFrom: z.string().optional(), // Source identifier
  // aplus-dev-studio specs/codexcli-approval-session-binding R10a — who sent this turn. Declared so
  // the strip-unknown parse keeps them for `inputAttendanceFromMeta`; `.catch` because a malformed
  // value must degrade to "unknown" (a person, who is waited for), never drop the user's turn.
  turnTrigger: z.string().optional().catch(undefined), // Desktop: user / schedule / autopilot / …
  source: z.string().optional().catch(undefined), // daemon writers: autonomous-quality-gate / agent-browser / byos-offline
  delegatedAttendance: z.enum(['unattended', 'attended']).optional().catch(undefined), // R12, from a delegating parent
  permissionMode: z.enum(['default', 'acceptEdits', 'bypassPermissions', 'plan', 'read-only', 'safe-yolo', 'yolo']).optional(), // Permission mode for this message
  model: z.string().nullable().optional(), // Model name for this message (null = reset)
  // Whether `model` is a pin the user chose or a per-turn pick a client router
  // made for a Default session. Only a pin is published as the session's active
  // model; publishing a router pick would freeze the session on it. Absent means
  // 'user' so clients that never auto-route (desktop, web) need no change.
  //
  // .catch() for the same reason as saycodePromptBlocks below: a malformed value
  // must never stop the message from being routed. It falls back to 'auto', not
  // to undefined: a client that sent a marker we cannot read has told us the
  // provenance is something other than a plain user pin, and undefined would
  // turn that unknown into a durable pin that freezes the session's model. An
  // omitted field still parses to undefined — only a present, invalid value
  // lands here.
  modelSource: z.enum(['user', 'auto']).optional().catch('auto'),
  fallbackModel: z.string().nullable().optional(), // Fallback model for this message (null = reset)
  effort: z.string().nullable().optional(), // Reasoning effort for this message (null = reset)
  customSystemPrompt: z.string().nullable().optional(), // Custom system prompt for this message (null = reset)
  // Shared transcripts retain the author prefix for older readers. Never infer it from typed text.
  chatAuthor: z.string().optional().catch(undefined),
  // Null preserves malformed input for explicit refusal. Only absence selects legacy behavior.
  sessionPrompt: z.object({
    v: z.literal(1),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
    seq: z.number().int().positive().safe().optional(),
    text: z.string().optional(),
  }).refine(p => (p.seq === undefined) !== (p.text === undefined)).nullish().catch(null),
  appendSystemPrompt: z.string().nullable().optional(), // Append to system prompt for this message (null = reset)
  saycodeSystemPromptEnabled: z.boolean().optional(), // Explicit policy for Saycode-owned instructions (missing = enabled for compatibility)
  // Envelope tokens of the client-turn blocks in appendSystemPrompt that belong to this one turn (a guide for
  // this question). Claude gets those with the turn input, never in the system prompt, so they cannot force a
  // provider restart (Saycode specs/claude-turn-relaunch-latency). .catch(): a malformed list is "none marked".
  turnOnlyPromptTokens: z.array(z.string().max(64)).max(32).optional().catch(undefined),
  // Envelope tokens of the client-turn blocks that stay valid for this client's following turns while unchanged
  // (Saycode specs/personal-memory-next-stages R15–R19: Desktop's personal memory in a private project). Once a turn
  // carrying such a block completed, later turns of the same provider context leave it out of their input. Not part
  // of the mode hash, like turnOnlyPromptTokens. .catch(): a malformed list is "none marked".
  carryOverPromptTokens: z.array(z.string().max(64)).max(32).optional().catch(undefined),
  // "the app sends this scheduled turn's result itself" (Saycode specs/automation-result-channel-delivery R9). Set by
  // the daemon only, for this one turn. Top-level rather than in saycodePromptBlocks: a session process from before
  // this key strips it and keeps the user's block overrides, where an emptied saycodePromptBlocks would reset them.
  automationDelivery: z.boolean().optional().catch(undefined),
  // Per-block overrides for individually toggleable Saycode-owned blocks. Delegation
  // blocks default on; other missing entries inherit saycodeSystemPromptEnabled. The
  // chat title instruction is deliberately excluded because it is always on.
  // nullable = reset to inherit, matching every other override field above.
  // .catch() because a failed safeParse in apiSession.routeIncomingMessage silently
  // stops routing the message as a user message: a malformed preference must degrade
  // to "no override", never swallow the user's turn.
  saycodePromptBlocks: z.object({
    agentOrchestration: z.boolean().optional(),
    coAuthoredCredit: z.boolean().optional(),
    workerDelegation: z.boolean().optional(),
    axBase: z.boolean().optional(),
    // TDD, commit rules and the development skills (Saycode specs/development-guidance-opt-out). Missing = on.
    developmentGuidance: z.boolean().optional(),
    // Not a preference: "the client sending this turn draws the next-steps card"
    // (specs/desktop-next-steps-card). Holds for its own message only — see
    // resolveMessagePromptBlocks.
    nextSteps: z.boolean().optional(),
    // Not a preference either: "the client sending this turn archives the conversation when the
    // agent asks" (specs/chat-agent-self-archive). Turn-scoped like nextSteps.
    archiveRequest: z.boolean().optional(),
  }).nullable().optional().catch(undefined),
  allowedTools: z.array(z.string()).nullable().optional(), // Allowed tools for this message (null = reset)
  disallowedTools: z.array(z.string()).nullable().optional(), // Disallowed tools for this message (null = reset)
  // .catch() for the same reason as saycodePromptBlocks above: a strict enum drops
  // the user's whole turn in routeIncomingMessage when a newer app sends a step this
  // CLI predates. An unlearned step degrades to "no explicit step", never to silence.
  axStep: z.enum(['plan', 'design', 'free']).optional().catch(undefined),
  difficultyRoutingIntent: DifficultyRoutingIntentSchema.optional().catch(undefined),
  difficultyRoutingPrompt: z.string().optional(),
  difficultyRoutingAuthorization: z.string().optional(),
  // Opt-in browser diagnostics only. The opaque id binds one daemon-local
  // duration record to its originating browser attempt; it is never a user,
  // session, message, or provider identifier.
  latencyTrace: z.object({
    version: z.literal(1),
    id: z.string().uuid(),
  }).optional().catch(undefined),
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
  localKey: z.string().optional(), // Mobile messages include this
  meta: MessageMetaSchema.optional()
}).transform(message => {
  if (!message.meta?.sessionPrompt || message.meta.chatAuthor !== 'inline') return message
  const header = /^<saycode-chat-author>([^\n]+)<\/saycode-chat-author>\n/.exec(message.content.text)
  if (!header) return message
  try {
    const author = JSON.parse(header[1])
    if (typeof author?.userId !== 'string' || !author.userId || typeof author.username !== 'string' || !author.username) return message
  } catch { return message }
  return {
    ...message,
    content: { ...message.content, text: message.content.text.slice(header[0].length) },
    meta: { ...message.meta, chatAuthor: header[0] },
  }
})

// Runtime-only durable identity supplied by ApiSessionClient from the trusted
// server message row. It is intentionally absent from UserMessageSchema so an
// encrypted client payload cannot choose or spoof this value.
export type UserMessage = z.infer<typeof UserMessageSchema> & {
  serverMessageId?: string
  serverSeq?: number
}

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
  /**
   * ACP session config option value (normalized for UI metadata consumers).
   */
  // `code` = protocol value ID, `value` = human label
  models?: Array<{ code: string; value: string; description?: string | null }>,
  currentModelCode?: string,
  operatingModes?: Array<{ code: string; value: string; description?: string | null }>,
  currentOperatingModeCode?: string,
  thoughtLevels?: Array<{ code: string; value: string; description?: string | null }>,
  currentThoughtLevelCode?: string,
  path: string,
  host: string,
  version?: string,
  setupTokenRotation?: { version: 1; principalType: 'machine'; bindingVersion: 0 | 2 },
  /** Captured session opt-in, retained only when ON for resume/recovery. */
  inputEvidenceEnabled?: boolean,
  /** Immutable initial copy is retained on the automation run, outside mutable native metadata. */
  automationExecutionSeedManifest?: import('@slopus/happy-wire').AutomationExecutionSeedManifest,
  runtimeCapabilities?: {
    sessionPrompt?: string,
    agentContact?: { v: 1; runtimeId: string; principal: 'account' | 'managed'; prompt: boolean; steer: boolean;
      inputEvidence: 1 | null; guardedPrompt: 1 | null; desktopInput?: 1; mode: 'remote' | 'local' | 'transitioning'; modeEpoch: number },
    saycodeSystemPromptPreference?: boolean,
    /**
     * aplus-dev-studio specs/codexcli-approval-session-binding R15 — this runtime records every
     * resolution, declines unattended prompts after the wait and puts `expiresAt` on them. Absent:
     * an older runtime (or an agent without the wait), which never expires anything.
     */
    approvalLifecycle?: 1,
    /**
     * Published by the running Claude process, never inferred from machine metadata. Clients may
     * offer Bash(<prefix>:*) only when this session advertises plain-v1; absent means unsupported,
     * including an older session that survived a daemon upgrade.
     */
    permissionGrants?: { bashPrefixMatcher: 'plain-v1' },
    /**
     * aplus-dev-studio-desktop specs/linked-pull-requests R1-3 — this session's agent has the
     * `saycode_pr_link`/`saycode_pr_watch` tools. Clients use it only for that; reading and writing
     * `linkedPullRequests` does not depend on it.
     */
    linkedPullRequests?: 1,
    /**
     * aplus-dev-studio-desktop specs/agent-background-work-panel R2/R4 — this runtime answers
     * `background-task-stop` for the tasks it lists. Absent: an older runtime; clients show the list without Stop.
     */
    backgroundTaskStop?: 1,
  },
  /**
   * aplus-dev-studio-desktop specs/linked-pull-requests R1-1 — up to 20 `LinkedPullRequest` entries
   * (claude/utils/linkedPullRequestTools.ts), written by the agent's tools and by Saycode Desktop.
   * `unknown` for the reason `difficultyRoutingState` is: another client writes it, so every reader
   * goes through `readLinkedPullRequests` and every writer keeps what it cannot read.
   */
  linkedPullRequests?: unknown,
  /** aplus-dev-studio specs/e2ee-machine-control-boundary R18 — reads bound session-scope requests. */
  rpcBinding?: RpcBindingCapability,
  name?: string,
  os?: string,
  summary?: {
    text: string,
    updatedAt: number,
    /** English kebab-case slug for the task, supplied alongside the title for use as a git branch name. */
    branchSlug?: string,
  },
  /** Set after a browser task was successfully created in this Happy session. */
  agentBrowserUsed?: boolean,
  promptSuggestion?: {
    text: string,
    provider: string,
    updatedAt: number
  } | null,
  machineId?: string,
  claudeSessionId?: string, // Claude Code session ID
  codexThreadId?: string, // Codex app-server thread ID
  sessionPromptUsed?: true, // Retained even when older runners replace runtimeCapabilities.
  acpSessionId?: string, // ACP agent session ID (OpenCode), continued with session/resume on a daemon resume
  tools?: string[],
  slashCommands?: string[],
  /**
   * Claude Code's live background tasks (`background_tasks_changed`), REPLACE on every publish. A turn starts
   * from `tasks: null` (no list yet; a reader that falls back to the transcript reads it from `startedAt`) unless
   * the last list still names live work, which stays until Claude Code replaces it. `available: false` is the
   * last list of a provider process that has ended.
   */
  claudeBackgroundTasks?: {
    startedAt: number;
    available: boolean;
    /**
     * `taskType` (the SDK `task_type`), `startedAt` (first listed) and, for a Bash/Monitor task, `command` and
     * `toolName` are aplus-dev-studio-desktop specs/agent-background-work-panel R1; readers treat them as optional.
     */
    tasks: Array<{ taskId: string; label: string; kind: 'shell' | 'agent'; taskType?: string; startedAt?: number; command?: string; toolName?: string }> | null;
  },
  /** `startedAt`: when this runtime first saw the terminal (specs/agent-background-work-panel R1). */
  codexBackgroundTasks?: Array<{ callId: string; command: string; processId?: string; status: 'running' | 'unknown'; startedAt?: number }>,
  /**
   * The Codex sub-agents (child threads) running now, the shape of `claudeBackgroundTasks`; REPLACE on every
   * publish. `taskId` is the child thread id, which is also the call id of its `CodexAgent` row.
   * `tasks` is null only with `available: false` (a Codex too old to report child threads).
   * aplus-dev-studio-desktop specs/subagent-running-indicator R11.
   */
  codexSubagentTasks?: {
    startedAt: number;
    available: boolean;
    tasks: Array<{ taskId: string; label: string; kind: 'agent' }> | null;
  },
  mcpServers?: Array<{ name: string; status: string; error?: string; checkedAt?: number }>,
  skills?: string[],
  plugins?: Array<{ name: string; path: string }>,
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
  /**
   * The permission mode this session applies to its next turn, as the runtime resolved it
   * (validation, the ambient-default downgrade guard and the sandbox policy already applied).
   * Published at start and on every change — a client message that switches it, a turn-scoped
   * abort reset — so any client can read the session's *current* mode, not only the mode the
   * sender itself last sent or the creation-time `dangerouslySkipPermissions`
   * (aplus-dev-studio-desktop #2187). Absent on older runtimes; readers treat that as unknown.
   */
  permissionMode?: PermissionMode
  /** When `permissionMode` was last published, on this runtime's clock (ms since epoch). */
  permissionModeUpdatedAt?: number
  /** Lineage for sessions created via the fork / duplicate flow. */
  parentSessionId?: string
  forkedFromMessageId?: string
  /**
   * Identity of the account that requested this session's creation, as
   * reported by the client (e.g. desktop app). Additive — absent on
   * sessions created before this field existed and on any spawn that
   * doesn't supply it (specs/session-created-by).
   */
  createdBy?: { accountId: string; displayName?: string }
  /**
   * The linked machine and its session this one was started for (aplus-dev-studio
   * specs/cross-machine-agent-delegation R9). Desktop shows the child under that parent only when the
   * parent's ledger names this session too.
   */
  delegatedFrom?: { machineId: string; sessionId: string }
  /**
   * The session runs on an organization LLM endpoint (aplus specs/org-llm-endpoints r3): written once by the daemon's
   * spawn, non-secret — ids only, never an address, a target or a token. A client reads it to know the conversation is
   * tied to that endpoint (and must not be continued in a new session under another source); a recovery with no local
   * record refuses a new session when it is present. Absent on every other session and on older runtimes.
   */
  personalLlmEndpoint?: import('@/daemon/personalLlmEndpoint').PersonalEndpointMarker
  orgLlmEndpoint?: { version: 1; bindingId: string; endpointId: string; selectedModel?: string }
  /**
   * Who started the session (`user`, `schedule`, `github-trigger`, …). An open
   * enum written once at creation; absent on older sessions and on spawns that
   * don't supply it, which readers treat as unknown — never as `user`
   * (aplus-dev-studio specs/session-source-metadata).
   */
  source?: SessionSource
  /**
   * Auto-routing state. Deliberately `unknown`: the record may be the pre-v2
   * shape (`{ difficulty, hardTurns, updatedAt }`), the versioned v2 shape, or
   * one written by a newer CLI that this build cannot represent. Every reader
   * goes through `normalizeRoutingSessionState`, which validates it and reports
   * an unreadable record as an unknown floor rather than as an absent one — a
   * typed field here would invite exactly the unchecked cast that loses that
   * distinction.
   */
  difficultyRoutingState?: unknown
};

export type AgentGoalStatus = {
  source: 'claude' | 'codex',
  observedAt: number,
  sourceSessionId?: string,
  sourceRevision?: string | number,
} & (
  | {
      status: 'unavailable',
      reason?: 'unsupported' | 'not_loaded' | 'stale' | 'malformed' | 'error' | 'unknown',
    }
  | {
      status: 'inactive',
      reason?: 'none' | 'cleared' | 'completed' | 'unknown',
    }
  | {
      status: 'active',
      sourceSessionId: string,
      text: string,
      /** Codex: why the goal is or is not running. Absent from older runtimes, which only report `active`. */
      phase?: 'active' | 'paused' | 'blocked' | 'usageLimited',
      capabilities?: {
        clear?: boolean,
        stop?: boolean,
        edit?: boolean,
        /** `goal-action {action:'resume'}` restarts a paused goal without changing its objective. */
        resume?: boolean,
      },
      progress?: {
        currentStep?: number,
        totalSteps?: number,
        steps?: Array<{
          text: string,
          status: 'pending' | 'in_progress' | 'completed',
        }>,
      },
    }
);

/** What a 1:1 messenger conversation may answer: a yes/no, or one option of a single-choice question. */
export type MessengerAnswer = 'approval' | 'question'

export type AgentState = {
  controlledByUser?: boolean | null | undefined
  requests?: {
    [id: string]: {
      tool: string,
      arguments: any,
      createdAt: number,
      /** aplus-dev-studio specs/agent-tool-policy R11 — present only on a tool policy `ask`. */
      policy?: PermissionPolicyMeta
      /**
       * aplus-dev-studio specs/codexcli-approval-session-binding R13 — when an unattended wait is
       * declined, on this process's clock. For display only: clients add `expiresAt - createdAt`
       * to the moment they first saw the request rather than comparing clocks.
       */
      expiresAt?: number
      /**
       * Saycode specs/channel-dm-approval-details R17·R18 — this process takes such an answer to this request from
       * the 1:1 messenger conversation that asked, beyond what the `channel-permission` event's `kind` says.
       * On the request, not the machine: a process started before an update must not have buttons offered for it.
       */
      messengerAnswer?: MessengerAnswer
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
      policy?: PermissionPolicyMeta,
      mode?: PermissionMode,
      decision?: 'approved' | 'approved_for_session' | 'denied' | 'abort',
      allowTools?: string[]
      /** codexcli-approval-session-binding plan §3.4 — which path settled it. Older clients ignore it. */
      resolution?: PermissionResolution
      /** Saycode specs/channel-dm-approval-details T18 — the option a messenger answer picked, so the app can show it. */
      answers?: Record<string, string>
    }
  }
  agentGoalStatus?: AgentGoalStatus
  /** A turn waiting to retry after a temporary API failure; `null` once it ran or was cancelled. */
  transientRetry?: AgentTransientRetry | null
  /** aplus-dev-studio specs/agent-tool-policy R16 — latest 50 `ask`/`blocked` decisions, no arguments. */
  toolPolicy?: { recent: ToolPolicyAuditRecord[] }
  /** aplus-dev-studio-desktop specs/codexcli-org-requirements R10.6, R16a — absent outside any organization. */
  orgRequirements?: OrgRequirementsAgentState
  /**
   * Saycode specs/cli-usage-limits-snapshot R8 — the plan rate-limit windows Claude last reported for this
   * session. Clients must tolerate window ids they don't recognize; absent from older runtimes.
   */
  usageLimits?: UsageLimits
}

export type UsageLimitWindowStatus = 'allowed' | 'allowed_warning' | 'rejected'

export type UsageLimitWindow = {
  /** Claude's window id (`five_hour`, `seven_day`, `seven_day_opus`, …), or `plan` when the provider did not say which. */
  id: string
  status?: UsageLimitWindowStatus
  /** Percent of the window used, 0-100. */
  utilization: number | null
  /** ISO 8601 time the window resets. */
  resetsAt: string | null
}

export type UsageLimits = {
  /** Epoch ms of the last change published. */
  capturedAt: number
  windows: UsageLimitWindow[]
}

/**
 * Saycode specs/claude-transient-retry — what a client needs to show a countdown. `retryAt` in the
 * past means a runtime that stopped while waiting left it behind; treat it as gone.
 */
export type AgentTransientRetry = {
  provider: 'claude'
  attempt: number
  maxAttempts: number
  reason: 'overloaded' | 'server_error' | 'timeout' | 'network'
  /** HTTP status of the final failure; `null` when no response arrived (connection, timeout). */
  status: number | null
  scheduledAt: number
  retryAt: number
}

/** aplus-dev-studio specs/agent-app-api — advertised as machine metadata `spawnSessionKey`. */
export const SPAWN_SESSION_KEY_CAPABILITY = { version: 1 as const };
