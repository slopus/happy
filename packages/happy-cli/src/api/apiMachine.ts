import { CODEX_SPAWN_EFFORTS } from '@/codex/reasoningEffort';
import { registerAntigravityModelCatalogHandler } from '@/agent/acp/antigravityModelCatalog';
import type { ConversationSessionLaunchRequest, ConversationSessionCancelRequest, ConversationSessionCancelResult } from '@/daemon/conversationSessionLaunch';
import { validConversationCodexConfiguration } from '@/daemon/conversationSessionLaunch';
import { PortableArchiveReadSchema, type PortableArchiveRead, ConversationSubmissionRequestSchema, extractSessionHistoryDependencies, type ConversationSubmissionRequest, type ConversationSubmissionResponse } from '@slopus/happy-wire';
import type { NativeToolResultPage } from '@/continuation/recoverToolResult';
import type { PortableContextExportPage } from '@/continuation/portableContextStore';
import {
    DelegationBatchRequestSchema,
    DelegationRequestSchema,
    MachineDelegationRolesRequestSchema,
    MachineHealthInspectRequestSchema,
    StewardRpcRequestSchema,
    TAILSCALE_DIRECT_RPC_METHODS,
    TailscaleConfigureRequestSchema,
    TailscaleIssueFileGrantRequestSchema,
    TailscaleLocalPreviewCloseRequestSchema,
    TailscaleLocalPreviewOpenRequestSchema,
    TailscaleStatusRequestSchema,
    type CodexModelCatalog,
    type DelegationBatchRequest,
    type DelegationBatchResponse,
    type DelegationRequest,
    type DelegationResponse,
    type MachineDelegationRolesRequest,
    type MachineHealthSnapshot,
    type StewardRpcRequest,
    type StewardRpcResponse,
} from '@slopus/happy-wire';
import { createMachineHealthCollector, type MachineHealthCollector } from '@/daemon/systemHealth';
import type { TailscaleDirectManager } from '@/tailscale/tailscaleDirectManager';
import { createCodingAgentService } from '@/environment/codingAgentService';
import { createArtifactRuntime, authorizeArtifactRoot, watchArtifactChanges, artifactAccountScope } from '@/modules/artifacts/runtime';
import { registerMotionAssociationCatalog } from '@/modules/motionWorkbench/associationCatalog';
import { registerProjectGoalHandlers, type ProjectGoalDependencies } from '@/modules/goalBoard/projectService';
import { projectGoalChangeState } from './projectGoalChangeState';
import { motionContextToolError, type MotionProjectLocalRequest, type MotionProjectActivity } from '@/modules/motionWorkbench/contextTools';
import { invokeBoundProjectCanvas } from '@/daemon/projectCanvasLocal';
import type { ProjectCanvasLocalRequest } from '@/modules/goalBoard/projectCanvasTools';
import { registerArtifactHandlers } from '@/modules/artifacts/rpc';
import { createMotionMachineHost, type MotionMachineSession } from '@/modules/motionWorkbench/machineHost';
import type { NativeSessionHooks } from '@/daemon/appDelegation/nativeSessionRuntime';
import { isRecordedStewardBotIdentity } from '@/daemon/stewardBotRegistry';
/**
 * WebSocket client for machine/daemon communication with Happy server
 * Similar to ApiSessionClient but for machine-scoped connections
 */

import { io, Socket } from 'socket.io-client';
import { startAppChatWorker } from '@/daemon/appDelegation/appChatWorker';
import { join } from 'node:path';
import { access, mkdir, readFile, realpath, rename, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { logger } from '@/ui/logger';
import { appendStewardTicket, deliverStewardReply } from '@/daemon/steward/delivery';
import { withCodexAccountThread } from '@/codex/codexAccountThread';
import { configuration } from '@/configuration';
import { MachineMetadata, DaemonState, Machine, Update, UpdateMachineBody, type Metadata, type ClientToServerEvents } from './types';
import { registerCommonHandlers, SpawnSessionOptions, SpawnSessionResult } from '../modules/common/registerCommonHandlers';
import { registerMachineWorkspaceFileHandlers } from '../modules/common/workspaceFiles';
import { encodeBase64, decodeBase64, encrypt, decrypt } from './encryption';
import { backoff } from '@/utils/time';
import { RpcHandlerManager } from './rpc/RpcHandlerManager';
import { createProcessRunner, resolveExecutable } from '@/environment/processRunner';
import { createGitHubCliAdapter } from '@/environment/githubCliAdapter';
import { createPawsCliAdapter } from '@/environment/pawsCliAdapter';
import { createEgoBrowserAdapter } from '@/environment/egoBrowserAdapter';
import { createWranglerAdapter } from '@/environment/wranglerAdapter';
import { createCloudflaredAdapter } from '@/environment/cloudflaredAdapter';
import { createEnvironmentService } from '@/environment/environmentService';
import { registerEnvironmentHandlers } from '@/environment/registerEnvironmentHandlers';
import { registerClaudeModelCatalogHandler } from '@/claude/modelCatalog';
import { registerMagpieModelCatalogHandler } from '@/codex/magpieModelCatalog';
import { detectCLIAvailability, CLIAvailability } from '@/utils/detectCLI';
import { detectResumeSupport, type ResumeSupport } from '@/resume/localHappyAgentAuth';
import { shouldReconnect } from '@/utils/lidState';
import { getProjectPath } from '@/claude/utils/path';
import {
    forkSession as claudeForkSession,
    forkAndTruncateSession as claudeForkAndTruncateSession,
    listClaudeRewindPoints,
    ForkTruncateUuidNotFoundError,
    ForkSourceMissingError,
} from '@/claude/utils/claudeSessionFork';
import {
    CodexForkRewindPointNotFoundError,
    forkCodexThread,
    listCodexRewindPoints,
} from '@/codex/codexThreadFork';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STARTUP_TRACE_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type TracedSpawnSessionOptions = SpawnSessionOptions & { traceId?: string };

function traceIdFromParams(value: unknown): string | undefined {
    return typeof value === 'string' && STARTUP_TRACE_ID_RE.test(value) ? value : undefined;
}

interface ServerToDaemonEvents {
    ephemeral: (data: {type?:string;machineId?:string}|null) => void;
    update: (data: Update) => void;
    'rpc-request': (data: { method: string, params: string }, callback: (response: string | Uint8Array) => void) => void;
    'rpc-registered': (data: { method: string }) => void;
    'rpc-unregistered': (data: { method: string }) => void;
    'rpc-error': (data: { type: string, error: string }) => void;
    auth: (data: { success: boolean, user: string }) => void;
    error: (data: { message: string }) => void;
}

interface DaemonToServerEvents {
    'update-metadata': ClientToServerEvents['update-metadata'];
    'machine-alive': (data: {
        machineId: string;
        time: number;
        health?: MachineHealthSnapshot;
    }) => void;

    'machine-update-metadata': (data: {
        machineId: string;
        metadata: string; // Encrypted MachineMetadata
        expectedVersion: number
    }, cb: (answer: {
        result: 'error'
    } | {
        result: 'version-mismatch'
        version: number,
        metadata: string
    } | {
        result: 'success',
        version: number,
        metadata: string
    }) => void) => void;

    'machine-update-state': (data: {
        machineId: string;
        daemonState: string; // Encrypted DaemonState
        expectedVersion: number
    }, cb: (answer: {
        result: 'error'
    } | {
        result: 'version-mismatch'
        version: number,
        daemonState: string
    } | {
        result: 'success',
        version: number,
        daemonState: string
    }) => void) => void;

    'rpc-register': (data: { method: string }) => void;
    'rpc-unregister': (data: { method: string }) => void;
    'rpc-call': (data: { method: string, params: any }, callback: (response: {
        ok: boolean
        result?: any
        error?: string
    }) => void) => void;
}

type MachineRpcHandlers = {
    resolveMotionSession?: (sessionId: string) => Promise<MotionMachineSession>;
    getMotionSessionAuthority?: (sessionId: string) => string | undefined;
    delegation?: (request: DelegationRequest) => Promise<DelegationResponse>;
    delegationBatch?: (request: DelegationBatchRequest) => Promise<DelegationBatchResponse>;
    delegationRoles?: (request: MachineDelegationRolesRequest) => Promise<DelegationResponse>;
    steward?: (request: StewardRpcRequest) => Promise<StewardRpcResponse>;
    stewardBots?: import('@/daemon/steward/globalBotService').GlobalStewardBotService;
    sessionAutoResume?: {
        readConfig: () => Promise<import('@slopus/happy-wire').SessionAutoResumeConfigReadResponse> | import('@slopus/happy-wire').SessionAutoResumeConfigReadResponse;
        writeConfig: (input: unknown) => Promise<import('@slopus/happy-wire').SessionAutoResumeConfigWriteResponse>;
    };
    prWatch?: {
        bind: (input: unknown) => Promise<import('@slopus/happy-wire').PrWatchActionResponse>;
        unbind: (input: unknown) => Promise<import('@slopus/happy-wire').PrWatchActionResponse>;
        refresh: (input: unknown) => Promise<import('@slopus/happy-wire').PrWatchActionResponse>;
        merge: (input: unknown) => Promise<import('@slopus/happy-wire').PrWatchActionResponse>;
    };
    workflow?: {
        resolveGate: (input: unknown) => Promise<import('@slopus/happy-wire').WorkflowResolveGateRpcResponse>;
        insertNode?: (input: unknown) => Promise<import('@slopus/happy-wire').WorkflowInsertNodeRpcResponse>;
    };
    delegationConnected?: () => void;
    queueConversationInput?: (request: ConversationSubmissionRequest) => Promise<ConversationSubmissionResponse>;
    conversationInputConnected?: () => void;
    spawnSession: (options: TracedSpawnSessionOptions) => Promise<SpawnSessionResult>;
    spawnConversationSession?: (request: ConversationSessionLaunchRequest) => Promise<SpawnSessionResult>;
    cancelConversationLaunch?: (request: ConversationSessionCancelRequest) => Promise<ConversationSessionCancelResult>;
    readConversationToolResult?: (request: { sourceSessionId: string; toolCallId: string; textOffset?: number }) => Promise<({ success: true } & NativeToolResultPage) | { success: false; error: string }>;
    readConversationContext?: (request: {
        sourceSessionId: string; textOffset?: number; acceptEncoding?: 'gzip-base64'; archiveRead?: PortableArchiveRead;
    }) => Promise<({ success: true } & PortableContextExportPage) | { success: false; error: string; archiveStorageScope?: string }>;
    resumeSession?: (sessionId: string, options?: { model?: string; permissionMode?: string; effort?: string | null; codexSessionGrant?: string; expectedFailedTurn?: { turnId?: string; updatedAt: number }; expectedWorkerPid?: number; restoreMetadataVersion?: number }) => Promise<SpawnSessionResult>;
    stopSession: (sessionId: string) => boolean;
    requestShutdown: () => void;
    refreshCodexUsage?: () => Promise<void>;
    refreshCodexAccountQuota?: (grant: string) => Promise<{ type: 'success'; accepted: boolean } | { type: 'error'; errorMessage: string }>;
    readCodexModelCatalog?: (params: unknown) => Promise<CodexModelCatalog>;
    refreshAgentUsage?: (params?: { providers?: Array<'codex' | 'antigravity' | 'claude'>; force?: boolean }) => Promise<{ type: 'success'; agentUsage?: unknown } | { type: 'error'; error: string }>;
    projectGoals?: Pick<ProjectGoalDependencies, 'history' | 'send' | 'conversationCatalog' | 'conversationIndex' | 'releaseConversationCatalog' | 'disposeConversationCatalog'>;
    tailscaleDirect?: TailscaleDirectManager;
    getTrackedSessionPids?: () => number[];
}

function requireNonEmptyString(value: unknown, name: string): string {
    if (typeof value !== 'string' || value.length === 0) {
        throw new Error(`${name} is required`);
    }
    return value;
}

export class ApiMachineClient {
    private scheduledRunner: { wake(): Promise<void>; stop(): void } | null = null;
    setScheduledTaskRunner(runner: { wake(): Promise<void>; stop(): void }): void { this.scheduledRunner = runner; }
    private delegationAvailable = false;
    private delegationRolesAvailable = false;
    private stewardAvailable = false;
    private stewardBotsAvailable = false;
    private sessionAutoResumeAvailable = false;
    private prWatchAvailable = false;
    private workflowRunAvailable = false;
    private delegationConnected?: () => void;
    private conversationInputConnected?: () => void;
    private conversationInputAvailable = false;
    private nativeSessionHooks?: NativeSessionHooks;
    setNativeSessionHooks(hooks: NativeSessionHooks): void { this.nativeSessionHooks = hooks; }
    private stopAppChatWorker: (() => void) | null = null;
    private socket!: Socket<ServerToDaemonEvents, DaemonToServerEvents>;
    private keepAliveInterval: NodeJS.Timeout | null = null;
    private lastKnownCLIAvailability: CLIAvailability | null = null;
    private lastKnownResumeSupport: ResumeSupport | null = null;
    private rpcHandlerManager: RpcHandlerManager;
    private artifactWatcher: { dispose(): void };
    private getArtifactStore: () => Promise<import('@/modules/artifacts/store').ArtifactStore>;
    private goalAssociationsAvailable = false;
    private projectGoals: ReturnType<typeof registerProjectGoalHandlers> | undefined;
    private motionWorkbench: ReturnType<typeof createMotionMachineHost> | undefined;
    private getTrackedSessionPids: () => number[] = () => [];
    private machineHealthCollector: MachineHealthCollector;

    async invokeProjectCanvas(request: ProjectCanvasLocalRequest, session?: Pick<Metadata, 'path' | 'goalBoard'>) {
        if (!this.projectGoals) throw new Error('Project canvas is unavailable on this machine');
        return invokeBoundProjectCanvas(this.projectGoals, request, session);
    }
    async invokeMotionProjectActivity(request: MotionProjectActivity) {
        if (!this.motionWorkbench) return { updated: false };
        const result = await this.motionWorkbench.activity(request);
        return result.ok ? { updated: true } : { updated: false, error: result.error.message };
    }
    async invokeMotionProjectContext(request: MotionProjectLocalRequest) {
        if (!this.motionWorkbench) return motionContextToolError(new Error('The machine film context service is unavailable. Reconnect the Paws daemon.'));
        const result = await this.motionWorkbench.handle({ sessionId: request.sessionId, method: 'motionWorkbenchContext',
            input: { projectPath: request.projectPath, ...(request.bindingId ? { bindingId: request.bindingId } : {}) } });
        return result.ok ? { content: [{ type: 'text' as const, text: JSON.stringify(result.value) }] }
            : motionContextToolError(new Error(result.error.message));
    }
    private resumeSessionHandler: ((sessionId: string, options?: { model?: string; permissionMode?: string; effort?: string | null; codexSessionGrant?: string; expectedFailedTurn?: { turnId?: string; updatedAt: number }; expectedWorkerPid?: number; restoreMetadataVersion?: number }) => Promise<SpawnSessionResult>) | null = null;
    private reconnectInterval: NodeJS.Timeout | null = null;
    readonly prewarmAntigravityModelCatalog: () => Promise<void>;
    constructor(
        private token: string,
        private machine: Machine,
        artifactIdentity?: Uint8Array
    ) {
        // Initialize RPC handler manager
        this.rpcHandlerManager = new RpcHandlerManager({
            scopePrefix: this.machine.id,
            encryptionKey: this.machine.encryptionKey,
            encryptionVariant: this.machine.encryptionVariant,
            logger: (msg, data) => logger.debug(msg, data)
        });

        const artifacts = createArtifactRuntime(artifactIdentity, this.machine.id);
        this.getArtifactStore = artifacts.getStore;
        registerArtifactHandlers(this.rpcHandlerManager, artifacts.getStore, undefined, authorizeArtifactRoot);
        const artifactStoreGetter = artifactIdentity && artifacts.supported ? artifacts.getStore : undefined;
        registerCommonHandlers(this.rpcHandlerManager, process.cwd(), artifactStoreGetter);
        registerMachineWorkspaceFileHandlers(this.rpcHandlerManager, process.cwd(), artifactStoreGetter);
        this.artifactWatcher = watchArtifactChanges(artifacts.getStore, async events => {
            await this.updateDaemonState(state => ({ ...state, status: state?.status ?? 'running', artifactChanges: events }));
        });

        // Keep issued previews and apply locks alive across socket reconnections.
        const runner = createProcessRunner();
        const sharedDependencies = {
            runner,
            resolveExecutable,
            env: process.env,
            platform: process.platform,
            architecture: process.arch,
            now: Date.now,
        };
        const homeDirectory = homedir();
        const resolveRealpath = async (path: string): Promise<string | null> => realpath(path).catch(() => null);
        const environmentService = createEnvironmentService([
            createGitHubCliAdapter({ ...sharedDependencies, resolveRealpath }),
            createPawsCliAdapter({ ...sharedDependencies, resolveRealpath }),
            createEgoBrowserAdapter({
                ...sharedDependencies,
                homeDirectory,
                readPlistValue: async (path, key) => {
                    const inspected = await runner.run('/usr/bin/plutil', ['-extract', key, 'raw', '-o', '-', path], {
                        timeoutMs: 5_000,
                        maxOutputBytes: 1024,
                        env: process.env,
                    });
                    const value = inspected.exitCode === 0 && !inspected.timedOut ? inspected.stdout.trim() : '';
                    return value.length > 0 ? value : null;
                },
            }),
            createWranglerAdapter({ ...sharedDependencies, resolveRealpath }),
            createCloudflaredAdapter({
                ...sharedDependencies,
                homeDirectory,
                resolveRealpath,
                pathExists: async (path) => access(path).then(() => true, () => false),
            }),
        ]);
        registerEnvironmentHandlers(this.rpcHandlerManager, environmentService);
        registerClaudeModelCatalogHandler(this.rpcHandlerManager);
        this.prewarmAntigravityModelCatalog = registerAntigravityModelCatalogHandler(this.rpcHandlerManager);
        registerMagpieModelCatalogHandler(this.rpcHandlerManager);
        const codingAgents = createCodingAgentService({ runner, env: process.env });
        this.rpcHandlerManager.registerHandler('coding-agents-inspect', (request: unknown) => codingAgents.inspect(request));
        this.rpcHandlerManager.registerHandler('coding-agent-update', async (request: unknown) => {
            const result = await codingAgents.update(request);
            if (result.success) await this.updateMachineMetadata(metadata => ({ ...(metadata ?? this.machine.metadata!), cliAvailability: detectCLIAvailability() }));
            return result;
        });

        this.machineHealthCollector = createMachineHealthCollector({
            getTrackedSessionPids: () => this.getTrackedSessionPids(),
        });
        this.rpcHandlerManager.registerHandler('machine-health-inspect', async (request: unknown) => {
            const parsed = request !== undefined && request !== null
                ? MachineHealthInspectRequestSchema.parse(request)
                : {};
            return this.machineHealthCollector.inspect(parsed);
        });
    }

    setRPCHandlers({
        delegation,
        delegationBatch,
        delegationRoles,
        steward,
        stewardBots,
        sessionAutoResume,
        prWatch,
        workflow,
        delegationConnected,
        queueConversationInput,
        conversationInputConnected,
        spawnSession,
        spawnConversationSession,
        cancelConversationLaunch,
        readConversationToolResult,
        readConversationContext,
        resumeSession,
        stopSession,
        requestShutdown,
        refreshCodexUsage,
        refreshCodexAccountQuota,
        readCodexModelCatalog,
        refreshAgentUsage,
        projectGoals,
        resolveMotionSession,
        getMotionSessionAuthority,
        tailscaleDirect,
        getTrackedSessionPids,
    }: MachineRpcHandlers) {
        if (getTrackedSessionPids) {
            this.getTrackedSessionPids = getTrackedSessionPids;
        }
        this.motionWorkbench?.dispose();
        this.motionWorkbench = undefined;
        if (this.rpcHandlerManager.hasHandler('motion-workbench')) this.rpcHandlerManager.unregisterHandler('motion-workbench');
        if (this.rpcHandlerManager.hasHandler('motion-association-catalog')) this.rpcHandlerManager.unregisterHandler('motion-association-catalog');
        if (resolveMotionSession && getMotionSessionAuthority) {
            const host = createMotionMachineHost({
                machineId: this.machine.id,
                catalogDirectory: join(configuration.happyHomeDir, 'motion-machine-projects', artifactAccountScope(this.machine.encryptionKey, configuration.serverUrl, this.machine.id)),
                resolveSession: resolveMotionSession,
                currentAuthority: getMotionSessionAuthority,
                onChange: async change => {
                    if (this.motionWorkbench !== host || !this.socket?.connected) return;
                    await this.updateDaemonState(state => ({ ...state, status: state?.status ?? 'running',
                        motionWorkbenchChanges: [...(state?.motionWorkbenchChanges ?? []).filter(row => row.sessionId !== change.sessionId || row.bindingId !== change.bindingId), change].slice(-32) }));
                },
            });
            this.motionWorkbench = host;
            registerMotionAssociationCatalog(this.rpcHandlerManager, join(configuration.happyHomeDir, 'motion-machine-projects', artifactAccountScope(this.machine.encryptionKey, configuration.serverUrl, this.machine.id)));
            this.rpcHandlerManager.registerHandler('motion-workbench', input => host.handle(input));
        }
        if (this.socket?.connected) void this.advertiseMotionWorkbench().catch(error => logger.debug('[API MACHINE] Failed to advertise motion workspace:', error));
        this.delegationAvailable = !!delegation;
        this.delegationRolesAvailable = !!delegationRoles;
        this.stewardAvailable = !!steward;
        this.stewardBotsAvailable = !!stewardBots;
        this.sessionAutoResumeAvailable = !!sessionAutoResume;
        this.prWatchAvailable = !!prWatch;
        this.workflowRunAvailable = !!workflow;
        this.delegationConnected = delegationConnected;
        this.conversationInputAvailable = !!queueConversationInput;
        this.conversationInputConnected = conversationInputConnected;
        if (this.rpcHandlerManager.hasHandler('queue-conversation-input')) this.rpcHandlerManager.unregisterHandler('queue-conversation-input');
        if (queueConversationInput) this.rpcHandlerManager.registerHandler('queue-conversation-input', (raw: unknown) => {
            const parsed = ConversationSubmissionRequestSchema.safeParse(raw);
            return parsed.success ? queueConversationInput(parsed.data) : Promise.resolve({ success: false as const, errorCode: 'invalid-request' as const });
        });
        if (delegation) this.rpcHandlerManager.registerHandler('delegation', (input: unknown) => delegation(DelegationRequestSchema.parse(input)));
        if (delegationBatch) this.rpcHandlerManager.registerHandler('delegation-batch', (input: unknown) => delegationBatch(DelegationBatchRequestSchema.parse(input)));
        if (delegationRoles) this.rpcHandlerManager.registerHandler('delegation-roles', (input: unknown) => delegationRoles(MachineDelegationRolesRequestSchema.parse(input)));
        if (this.rpcHandlerManager.hasHandler('steward')) this.rpcHandlerManager.unregisterHandler('steward');
        if (steward) this.rpcHandlerManager.registerHandler('steward', (input: unknown) => {
            const parsed = StewardRpcRequestSchema.safeParse(input);
            return parsed.success
                ? deliverStewardReply(parsed.data, steward, ticket => this.updateDaemonState(state => ({
                    ...state,
                    status: state?.status ?? 'running',
                    stewardCompletions: appendStewardTicket(state?.stewardCompletions, ticket),
                }), { timeoutMs: 8_000 }))
                : Promise.resolve({ success: false as const, error: 'Invalid steward request', errorCode: 'invalid-request' });
        });
        for (const method of [
            'stewardBotList',
            'stewardBotCreate',
            'stewardBotDelete',
            'stewardBotConfigRead',
            'stewardBotConfigWrite',
            'stewardBotLaunch',
            'stewardBotSkillCatalog',
            'stewardBotThreadContextRead',
            'stewardBotThreadContextWrite',
        ]) {
            if (this.rpcHandlerManager.hasHandler(method)) this.rpcHandlerManager.unregisterHandler(method);
        }
        if (stewardBots) {
            this.rpcHandlerManager.registerHandler('stewardBotList', (input: unknown) => stewardBots.list(input));
            this.rpcHandlerManager.registerHandler('stewardBotCreate', (input: unknown) => stewardBots.create(input));
            this.rpcHandlerManager.registerHandler('stewardBotDelete', (input: unknown) => stewardBots.delete(input));
            this.rpcHandlerManager.registerHandler('stewardBotConfigRead', (input: unknown) => stewardBots.configRead(input));
            this.rpcHandlerManager.registerHandler('stewardBotConfigWrite', (input: unknown) => stewardBots.configWrite(input));
            this.rpcHandlerManager.registerHandler('stewardBotLaunch', (input: unknown) => stewardBots.launch(input));
            this.rpcHandlerManager.registerHandler('stewardBotSkillCatalog', (input: unknown) => stewardBots.skillCatalog(input));
            this.rpcHandlerManager.registerHandler('stewardBotThreadContextRead', (input: unknown) => stewardBots.threadContextRead(input));
            this.rpcHandlerManager.registerHandler('stewardBotThreadContextWrite', (input: unknown) => stewardBots.threadContextWrite(input));
        }
        for (const method of ['sessionAutoResumeConfigRead', 'sessionAutoResumeConfigWrite']) {
            if (this.rpcHandlerManager.hasHandler(method)) this.rpcHandlerManager.unregisterHandler(method);
        }
        if (sessionAutoResume) {
            this.rpcHandlerManager.registerHandler('sessionAutoResumeConfigRead', () => sessionAutoResume.readConfig());
            this.rpcHandlerManager.registerHandler('sessionAutoResumeConfigWrite', (input: unknown) => sessionAutoResume.writeConfig(input));
        }
        for (const method of ['prWatchBind', 'prWatchUnbind', 'prWatchRefresh', 'prWatchMerge']) {
            if (this.rpcHandlerManager.hasHandler(method)) this.rpcHandlerManager.unregisterHandler(method);
        }
        if (prWatch) {
            this.rpcHandlerManager.registerHandler('prWatchBind', (input: unknown) => prWatch.bind(input));
            this.rpcHandlerManager.registerHandler('prWatchUnbind', (input: unknown) => prWatch.unbind(input));
            this.rpcHandlerManager.registerHandler('prWatchRefresh', (input: unknown) => prWatch.refresh(input));
            this.rpcHandlerManager.registerHandler('prWatchMerge', (input: unknown) => prWatch.merge(input));
        }
        for (const method of ['workflowResolveGate', 'workflowInsertNode']) {
            if (this.rpcHandlerManager.hasHandler(method)) {
                this.rpcHandlerManager.unregisterHandler(method);
            }
        }
        if (workflow) {
            this.rpcHandlerManager.registerHandler('workflowResolveGate', (input: unknown) => workflow.resolveGate(input));
            if (workflow.insertNode) {
                this.rpcHandlerManager.registerHandler('workflowInsertNode', (input: unknown) => workflow.insertNode!(input));
            }
        }
        if (this.socket?.connected) {
            this.advertiseDelegation();
            this.delegationConnected?.();
            this.conversationInputConnected?.();
        }
        this.resumeSessionHandler = resumeSession ?? null;
        if (spawnConversationSession) this.rpcHandlerManager.registerHandler('spawn-conversation-session', async (params: any) => {
            const rootSessionId = requireNonEmptyString(params?.rootSessionId, 'rootSessionId');
            const sourceSessionId = requireNonEmptyString(params?.sourceSessionId, 'sourceSessionId');
            if (!UUID_RE.test(params?.requestId ?? '') || !['claude', 'codex', 'opencode', 'antigravity'].includes(params?.targetAgent)) {
                return { type: 'error', notDispatched: true, errorMessage: 'This agent does not support complete conversation context.' };
            }
            if (params.magpieModel !== undefined && (params.targetAgent !== 'codex' || typeof params.magpieModel !== 'string'
                || !params.magpieModel.trim() || params.magpieModel.length > 512 || params.codexSessionGrant !== undefined
                || params.expectedCodexAccountProfileId != null)) throw new Error('Invalid native Codex connection selection');
            if (params.expectedCodexAccountProfileId != null && typeof params.expectedCodexAccountProfileId !== 'string') throw new Error('Invalid Codex account selection');
            if (params.codexSessionGrant !== undefined && (params.targetAgent !== 'codex' || typeof params.codexSessionGrant !== 'string'
                || !/^[A-Za-z0-9_-]{43}$/.test(params.codexSessionGrant))) throw new Error('Invalid Codex account grant');
            if (!validConversationCodexConfiguration(params)) throw new Error('Invalid Codex conversation startup configuration');
            // No client-supplied native ID, cwd, launch environment, or fork flags
            // can cross this boundary. The daemon resolves those from fresh state.
            return spawnConversationSession({ rootSessionId, sourceSessionId, requestId: params.requestId,
                targetAgent: params.targetAgent, expectedCodexAccountProfileId: params.expectedCodexAccountProfileId ?? null,
                ...(params.magpieModel ? { magpieModel: params.magpieModel } : {}),
                ...(params.codexSessionGrant ? { codexSessionGrant: params.codexSessionGrant } : {}),
                ...(params.codexModel !== undefined ? { codexModel: params.codexModel } : {}),
                ...(params.codexEffort !== undefined ? { codexEffort: params.codexEffort } : {}),
                ...(params.codexPermissionMode !== undefined ? { codexPermissionMode: params.codexPermissionMode } : {}),
                ...(traceIdFromParams(params.traceId) ? { traceId: traceIdFromParams(params.traceId) } : {}),
            });
        });
        if (readConversationToolResult) this.rpcHandlerManager.registerHandler('read-conversation-tool-result', async (params: any) => {
            if (typeof params?.sourceSessionId !== 'string' || !params.sourceSessionId || typeof params.toolCallId !== 'string'
                || !params.toolCallId || params.toolCallId.length > 1024 || (params.textOffset !== undefined
                    && (!Number.isSafeInteger(params.textOffset) || params.textOffset < 0))) return { success: false, error: 'Invalid native tool history request.' };
            return readConversationToolResult({ sourceSessionId: params.sourceSessionId, toolCallId: params.toolCallId,
                ...(params.textOffset !== undefined ? { textOffset: params.textOffset } : {}) });
        });
        if (cancelConversationLaunch) this.rpcHandlerManager.registerHandler('cancel-conversation-launch', async (params: any) => {
            if (typeof params?.rootSessionId !== 'string' || !params.rootSessionId || typeof params.sourceSessionId !== 'string'
                || !params.sourceSessionId || !UUID_RE.test(params.requestId ?? '')) return { success: false, error: 'Invalid conversation cancellation request.' };
            return cancelConversationLaunch({ rootSessionId: params.rootSessionId, sourceSessionId: params.sourceSessionId, requestId: params.requestId });
        });
        if (readConversationContext) this.rpcHandlerManager.registerHandler('read-conversation-context', async (params: any) => {
            if (typeof params?.sourceSessionId !== 'string' || !params.sourceSessionId
                || (params.textOffset !== undefined && (!Number.isSafeInteger(params.textOffset) || params.textOffset < 0))
                || (params.acceptEncoding !== undefined && params.acceptEncoding !== 'gzip-base64')) {
                return { success: false, error: 'Invalid frozen context request.' };
            }
            const archiveRead = PortableArchiveReadSchema.optional().safeParse(params.archiveRead);
            if (!archiveRead.success) return { success: false, error: 'Invalid frozen context request.' };
            return readConversationContext({ sourceSessionId: params.sourceSessionId,
                ...(archiveRead.data ? { archiveRead: archiveRead.data } : {}),
                ...(params.textOffset !== undefined ? { textOffset: params.textOffset } : {}),
                ...(params.acceptEncoding !== undefined ? { acceptEncoding: params.acceptEncoding } : {}) });
        });
        this.projectGoals?.dispose();
        this.goalAssociationsAvailable = !!projectGoals && !!resolveMotionSession;
        if (projectGoals) this.projectGoals = registerProjectGoalHandlers(this.rpcHandlerManager, {
            ...projectGoals, machineId: this.machine.id, readSession: resolveMotionSession ? async id => (await resolveMotionSession(id)).metadata as Metadata : undefined, spawn: spawnSession, workingDirectory: process.cwd(),
            getArtifactStore: this.getArtifactStore,
            storageDirectory: join(configuration.happyHomeDir, 'goal-projects', artifactAccountScope(this.machine.encryptionKey, configuration.serverUrl, this.machine.id)),
            changed: async (change) => { await this.updateDaemonState(state => projectGoalChangeState(state, change)); },
        });

        type SpawnLaunchEntry = {
            fingerprint: string;
            promise?: Promise<SpawnSessionResult>;
            result?: SpawnSessionResult;
            updatedAt: number;
        };
        const spawnLaunchDedupe = new Map<string, SpawnLaunchEntry>();
        const MAX_SPAWN_LAUNCH_DEDUPE = 1024;
        const SPAWN_LAUNCH_DEDUPE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
        const safeMachineId = this.machine.id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128) || 'default';
        const dedupeDir = join(configuration.happyHomeDir, 'daemon-spawn-launch-dedupe');
        const dedupeFile = join(dedupeDir, `${safeMachineId}.json`);
        let dedupeLoaded: Promise<void> | null = null;
        let dedupeWriteTail = Promise.resolve();

        const loadSpawnLaunchDedupe = (): Promise<void> => {
            if (dedupeLoaded) return dedupeLoaded;
            dedupeLoaded = (async () => {
                try {
                    const raw = await readFile(dedupeFile, 'utf8');
                    const parsed = JSON.parse(raw);
                    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;
                    const cutoff = Date.now() - SPAWN_LAUNCH_DEDUPE_TTL_MS;
                    for (const [key, value] of Object.entries(parsed as Record<string, any>)) {
                        if (
                            typeof key === 'string' && key.length > 0 && key.length <= 128
                            && value && typeof value === 'object'
                            && typeof value.fingerprint === 'string'
                            && typeof value.sessionId === 'string' && value.sessionId.length > 0
                            && typeof value.updatedAt === 'number' && value.updatedAt >= cutoff
                            && !spawnLaunchDedupe.has(key)
                        ) {
                            spawnLaunchDedupe.set(key, {
                                fingerprint: value.fingerprint,
                                result: { type: 'success', sessionId: value.sessionId },
                                updatedAt: value.updatedAt,
                            });
                        }
                    }
                } catch {
                    // Missing or unreadable dedupe file starts fresh without blocking spawns.
                }
            })();
            return dedupeLoaded;
        };

        const persistSpawnLaunchDedupe = (): Promise<void> => {
            const snapshot: Record<string, { fingerprint: string; sessionId: string; updatedAt: number }> = {};
            const cutoff = Date.now() - SPAWN_LAUNCH_DEDUPE_TTL_MS;
            const committed: Array<[string, { fingerprint: string; sessionId: string; updatedAt: number }]> = [];
            for (const [key, entry] of spawnLaunchDedupe) {
                if (entry.result?.type === 'success' && entry.updatedAt >= cutoff) {
                    committed.push([key, {
                        fingerprint: entry.fingerprint,
                        sessionId: entry.result.sessionId,
                        updatedAt: entry.updatedAt,
                    }]);
                }
            }
            committed.sort((a, b) => a[1].updatedAt - b[1].updatedAt);
            for (const [key, rec] of committed.slice(-MAX_SPAWN_LAUNCH_DEDUPE)) {
                snapshot[key] = rec;
            }
            const writeOp = dedupeWriteTail.then(async () => {
                try {
                    await mkdir(dedupeDir, { recursive: true });
                    const tmpFile = `${dedupeFile}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`;
                    await writeFile(tmpFile, JSON.stringify(snapshot), 'utf8');
                    await rename(tmpFile, dedupeFile);
                } catch (err) {
                    logger.debug(`[API MACHINE] Failed to persist spawn launch dedupe: ${err instanceof Error ? err.message : String(err)}`);
                }
            });
            dedupeWriteTail = writeOp.catch(() => {});
            return writeOp;
        };

        this.rpcHandlerManager.registerHandler('spawn-happy-session', async (params: any) => {
            const { directory, sessionId, approvedNewDirectoryCreation, agent, environmentVariables, token, codexSessionGrant, model: requestedModel, effort, resumeClaudeSessionId, resumeCodexThreadId, parentSessionId, forkedFromMessageId, launchRequestId: rawLaunchRequestId } = params || {};
            const magpie = requestedModel?.connection === 'magpie';
            const magpieModel = magpie ? requestedModel.id : undefined;
            const model = magpie ? undefined : requestedModel;
            const traceId = traceIdFromParams(params?.traceId);
            const launchRequestId = typeof rawLaunchRequestId === 'string' && rawLaunchRequestId.trim().length > 0 && rawLaunchRequestId.length <= 128
                ? rawLaunchRequestId.trim()
                : undefined;

            if (!directory) {
                throw new Error('Directory is required');
            }
            if ((requestedModel !== undefined || effort !== undefined) && agent !== 'codex') {
                throw new Error('Model and effort are supported only for Codex sessions');
            }
            if (model !== undefined && (typeof model !== 'string' || model.length === 0)) {
                throw new Error('Codex model must be a non-empty string');
            }
            if (effort !== undefined && !CODEX_SPAWN_EFFORTS.includes(effort)) {
                throw new Error(`Codex effort must be one of: ${CODEX_SPAWN_EFFORTS.join(', ')}`);
            }

            if (magpie && (typeof magpieModel !== 'string' || !magpieModel.trim() || magpieModel.length > 512
                || codexSessionGrant !== undefined || token !== undefined
                || sessionId || resumeClaudeSessionId || resumeCodexThreadId || parentSessionId || forkedFromMessageId)) {
                throw new Error('Magpie selection requires a fresh native Codex session');
            }

            const fingerprint = launchRequestId
                ? JSON.stringify({
                    directory,
                    agent: agent ?? null,
                    magpieModel: magpieModel ?? null,
                    model: model ?? null,
                    effort: effort ?? null,
                    hasCodexGrant: codexSessionGrant !== undefined,
                    parentSessionId: parentSessionId ?? null,
                    forkedFromMessageId: forkedFromMessageId ?? null,
                })
                : null;

            if (launchRequestId && fingerprint) {
                await loadSpawnLaunchDedupe();
                const existing = spawnLaunchDedupe.get(launchRequestId);
                if (existing) {
                    if (existing.fingerprint !== fingerprint) {
                        return { type: 'error', errorMessage: 'Launch request configuration mismatch' };
                    }
                    const resolved = existing.result ?? (existing.promise ? await existing.promise : undefined);
                    if (resolved?.type === 'success') {
                        logger.debug(`[API MACHINE] Deduplicated spawn-happy-session ${launchRequestId} -> ${resolved.sessionId}`);
                        return { type: 'success', sessionId: resolved.sessionId };
                    }
                    // Previous attempt failed deterministically; allow a clean retry.
                    if (spawnLaunchDedupe.get(launchRequestId) === existing) {
                        spawnLaunchDedupe.delete(launchRequestId);
                    }
                }
            }

            const runSpawn = async (): Promise<SpawnSessionResult> => spawnSession({
                directory,
                sessionId,
                machineId: this.machine.id,
                approvedNewDirectoryCreation,
                agent,
                environmentVariables,
                token,
                codexSessionGrant,
                ...(magpieModel ? { magpieModel } : {}),
                model,
                effort,
                resumeClaudeSessionId,
                resumeCodexThreadId,
                parentSessionId,
                forkedFromMessageId,
                ...(traceId ? { traceId } : {}),
            });

            let result: SpawnSessionResult;
            if (launchRequestId && fingerprint) {
                const promise = runSpawn();
                const entry: SpawnLaunchEntry = { fingerprint, promise, updatedAt: Date.now() };
                if (spawnLaunchDedupe.size >= MAX_SPAWN_LAUNCH_DEDUPE) {
                    for (const [candidateKey, candidate] of spawnLaunchDedupe) {
                        // Never evict an in-flight spawn entry.
                        if (candidate.result) {
                            spawnLaunchDedupe.delete(candidateKey);
                            break;
                        }
                    }
                }
                spawnLaunchDedupe.set(launchRequestId, entry);
                try {
                    result = await promise;
                    if (result.type === 'success') {
                        entry.result = result;
                        entry.promise = undefined;
                        entry.updatedAt = Date.now();
                        await persistSpawnLaunchDedupe();
                    } else if (spawnLaunchDedupe.get(launchRequestId) === entry) {
                        spawnLaunchDedupe.delete(launchRequestId);
                    }
                } catch (error) {
                    if (spawnLaunchDedupe.get(launchRequestId) === entry) {
                        spawnLaunchDedupe.delete(launchRequestId);
                    }
                    throw error;
                }
            } else {
                result = await runSpawn();
            }

            switch (result.type) {
                case 'success':
                    logger.debug(`[API MACHINE] Spawned session ${result.sessionId}`);
                    return { type: 'success', sessionId: result.sessionId };

                case 'requestToApproveDirectoryCreation':
                    logger.debug('[API MACHINE] Directory creation approval required');
                    return { type: 'requestToApproveDirectoryCreation', directory: result.directory };

                case 'error':
                    return { type: 'error', errorMessage: result.errorMessage };
            }
        });

        this.syncResumeSessionRpcRegistration();

        // Register stop session handler
        this.rpcHandlerManager.registerHandler('stop-session', (params: any) => {
            const { sessionId } = params || {};

            if (!sessionId) {
                throw new Error('Session ID is required');
            }

            const success = stopSession(sessionId);
            if (!success) {
                throw new Error('Session not found or failed to stop');
            }

            logger.debug(`[API MACHINE] Stopped session ${sessionId}`);
            return { message: 'Session stopped' };
        });

        if (refreshCodexUsage) {
            this.rpcHandlerManager.registerHandler('refresh-codex-usage', async () => {
                await refreshCodexUsage();
                return { type: 'success' };
            });
        }
        if (refreshCodexAccountQuota) {
            this.rpcHandlerManager.registerHandler('refresh-codex-account-quota', async (params: unknown) => {
                const grant = typeof (params as { grant?: unknown } | null)?.grant === 'string' ? (params as { grant: string }).grant : '';
                if (!/^[A-Za-z0-9_-]{43}$/.test(grant)) throw new Error('A valid Codex quota probe grant is required');
                return refreshCodexAccountQuota(grant);
            });
        }
        if (this.rpcHandlerManager.hasHandler('codex-model-catalog')) {
            this.rpcHandlerManager.unregisterHandler('codex-model-catalog');
        }
        if (readCodexModelCatalog) {
            this.rpcHandlerManager.registerHandler('codex-model-catalog', async (params: unknown) => readCodexModelCatalog(params));
        }
        if (refreshAgentUsage) {
            this.rpcHandlerManager.registerHandler('refresh-agent-usage', async (params: unknown) => {
                const raw = (params && typeof params === 'object') ? params as { providers?: unknown; force?: unknown } : {};
                const validProviders = Array.isArray(raw.providers)
                    ? raw.providers.filter((item): item is 'codex' | 'antigravity' | 'claude' => (
                        item === 'codex' || item === 'antigravity' || item === 'claude'
                    ))
                    : undefined;
                return refreshAgentUsage({
                    ...(validProviders && validProviders.length > 0 ? { providers: validProviders } : {}),
                    force: raw.force === true,
                });
            });
        }

        // Register Claude session fork handlers (used by app-side fork /
        // duplicate flows). These take the source session's working
        // directory and underlying Claude UUID, copy the on-disk JSONL
        // — optionally truncated at a chosen message — and return the new
        // Claude UUID. The caller then spawns a fresh Happy session with
        // `resumeClaudeSessionId` set so `claude --resume <newUuid>`
        // continues the conversation.
        this.rpcHandlerManager.registerHandler('claude-fork-session', async (params: any) => {
            const { directory, targetDirectory, claudeSessionId, sourceSessionId } = params || {};
            if (typeof directory !== 'string' || directory.length === 0) {
                throw new Error('directory is required');
            }
            if (typeof claudeSessionId !== 'string' || !UUID_RE.test(claudeSessionId)) {
                throw new Error('claudeSessionId must be a valid UUID');
            }
            if (targetDirectory !== undefined && (typeof targetDirectory !== 'string' || targetDirectory.length === 0)) {
                throw new Error('targetDirectory must be a non-empty string');
            }
            if (await isRecordedStewardBotIdentity({
                sessionId: typeof sourceSessionId === 'string' ? sourceSessionId : undefined,
                claudeSessionId,
            })) {
                throw new Error('Steward Bot sessions cannot be natively forked into ordinary sessions.');
            }
            try {
                const newClaudeSessionId = await claudeForkSession(
                    getProjectPath(directory),
                    claudeSessionId,
                    getProjectPath(targetDirectory ?? directory),
                );
                return { type: 'success', newClaudeSessionId };
            } catch (error) {
                if (error instanceof ForkSourceMissingError) {
                    throw new Error('Claude session file not found on this machine');
                }
                throw error;
            }
        });

        // List user-text rewind points directly from the on-disk JSONL.
        // The server-side session log misses claudeUuid for messages typed
        // live in the app (legacy `sentFrom: 'web'` path); disk is the
        // source of truth and carries the right uuids for every message.
        this.rpcHandlerManager.registerHandler('claude-list-rewind-points', async (params: any) => {
            const { directory, claudeSessionId, sourceSessionId } = params || {};
            if (typeof directory !== 'string' || directory.length === 0) {
                throw new Error('directory is required');
            }
            if (typeof claudeSessionId !== 'string' || !UUID_RE.test(claudeSessionId)) {
                throw new Error('claudeSessionId must be a valid UUID');
            }
            if (await isRecordedStewardBotIdentity({
                sessionId: typeof sourceSessionId === 'string' ? sourceSessionId : undefined,
                claudeSessionId,
            })) {
                throw new Error('Steward Bot sessions cannot be natively rewound into ordinary sessions.');
            }
            try {
                const points = await listClaudeRewindPoints(getProjectPath(directory), claudeSessionId);
                return { type: 'success', points };
            } catch (error) {
                if (error instanceof ForkSourceMissingError) {
                    throw new Error('Claude session file not found on this machine');
                }
                throw error;
            }
        });

        this.rpcHandlerManager.registerHandler('claude-duplicate-session', async (params: any) => {
            const { directory, claudeSessionId, cutAfterUuid, sourceSessionId } = params || {};
            if (typeof directory !== 'string' || directory.length === 0) {
                throw new Error('directory is required');
            }
            if (typeof claudeSessionId !== 'string' || !UUID_RE.test(claudeSessionId)) {
                throw new Error('claudeSessionId must be a valid UUID');
            }
            if (typeof cutAfterUuid !== 'string' || !UUID_RE.test(cutAfterUuid)) {
                throw new Error('cutAfterUuid must be a valid UUID');
            }
            if (await isRecordedStewardBotIdentity({
                sessionId: typeof sourceSessionId === 'string' ? sourceSessionId : undefined,
                claudeSessionId,
            })) {
                throw new Error('Steward Bot sessions cannot be natively duplicated into ordinary sessions.');
            }
            try {
                const newClaudeSessionId = await claudeForkAndTruncateSession(
                    getProjectPath(directory),
                    claudeSessionId,
                    cutAfterUuid,
                );
                return { type: 'success', newClaudeSessionId };
            } catch (error) {
                if (error instanceof ForkSourceMissingError) {
                    throw new Error('Claude session file not found on this machine');
                }
                if (error instanceof ForkTruncateUuidNotFoundError) {
                    throw new Error(
                        'The chosen rewind point is no longer present in the source session — try forking without truncation',
                    );
                }
                throw error;
            }
        });

        this.rpcHandlerManager.registerHandler('codex-fork-thread', async (params: any) => {
            const directory = requireNonEmptyString(params?.directory, 'directory');
            const codexThreadId = requireNonEmptyString(params?.codexThreadId, 'codexThreadId');

            const sourceSessionId = requireNonEmptyString(params?.sourceSessionId, 'sourceSessionId (Codex source history unavailable)');
            const result = await withCodexAccountThread({ sourceSessionId, codexThreadId }, (client) => forkCodexThread(client, {
                threadId: codexThreadId,
                cwd: directory,
                deferGoalContinuation: true,
            }), { rejectIfStewardBot: true });
            return result;
        });

        this.rpcHandlerManager.registerHandler('codex-list-rewind-points', async (params: any) => {
            const codexThreadId = requireNonEmptyString(params?.codexThreadId, 'codexThreadId');

            const sourceSessionId = requireNonEmptyString(params?.sourceSessionId, 'sourceSessionId (Codex source history unavailable)');
            return withCodexAccountThread({ sourceSessionId, codexThreadId }, async (client) => {
                const { thread } = await client.readThread({
                    threadId: codexThreadId,
                    includeTurns: true,
                });
                return {
                    type: 'success',
                    points: listCodexRewindPoints(thread),
                };
            }, { rejectIfStewardBot: true });
        });

        this.rpcHandlerManager.registerHandler('codex-duplicate-thread', async (params: any) => {
            const directory = requireNonEmptyString(params?.directory, 'directory');
            const codexThreadId = requireNonEmptyString(params?.codexThreadId, 'codexThreadId');
            if (params?.cutBeforeItemId !== undefined && params?.cutAfterItemId !== undefined) {
                throw new Error('Cannot combine Codex fork boundaries');
            }
            const cutBeforeItemId = params?.cutBeforeItemId === undefined
                ? undefined : requireNonEmptyString(params.cutBeforeItemId, 'cutBeforeItemId');
            const cutAfterItemId = cutBeforeItemId ? undefined : requireNonEmptyString(params?.cutAfterItemId, 'cutAfterItemId');
            const retainSelectedTurn = params?.retainSelectedTurn === true;

            try {
                const sourceSessionId = requireNonEmptyString(params?.sourceSessionId, 'sourceSessionId (Codex source history unavailable)');
                return await withCodexAccountThread({ sourceSessionId, codexThreadId }, (client) => forkCodexThread(client, {
                    threadId: codexThreadId,
                    cwd: directory,
                    cutAfterItemId,
                    cutBeforeItemId,
                    retainSelectedTurn,
                    deferGoalContinuation: true,
                }), { rejectIfStewardBot: true });
            } catch (error) {
                if (error instanceof CodexForkRewindPointNotFoundError) {
                    throw new Error(
                        'The chosen rewind point is no longer present in the source Codex thread — try forking without truncation',
                    );
                }
                throw error;
            }
        });

        // Register stop daemon handler
        this.rpcHandlerManager.registerHandler('stop-daemon', () => {
            logger.debug('[API MACHINE] Received stop-daemon RPC request');

            // Trigger shutdown callback after a delay
            setTimeout(() => {
                logger.debug('[API MACHINE] Initiating daemon shutdown from RPC');
                requestShutdown();
            }, 100);

            return { message: 'Daemon stop request acknowledged, starting shutdown sequence...' };
        });

        for (const method of Object.values(TAILSCALE_DIRECT_RPC_METHODS)) {
            if (this.rpcHandlerManager.hasHandler(method)) {
                this.rpcHandlerManager.unregisterHandler(method);
            }
        }
        if (tailscaleDirect) {
            this.rpcHandlerManager.registerHandler(TAILSCALE_DIRECT_RPC_METHODS.status, async (raw: unknown) => {
                const parsed = TailscaleStatusRequestSchema.safeParse(raw);
                return tailscaleDirect.getStatus(parsed.success ? parsed.data : undefined);
            });
            this.rpcHandlerManager.registerHandler(TAILSCALE_DIRECT_RPC_METHODS.configure, async (raw: unknown) => {
                const parsed = TailscaleConfigureRequestSchema.safeParse(raw);
                if (!parsed.success) {
                    return { success: false, snapshot: tailscaleDirect.getSnapshot(), error: 'Invalid Tailscale configuration request.' };
                }
                return tailscaleDirect.configure(parsed.data);
            });
            this.rpcHandlerManager.registerHandler(TAILSCALE_DIRECT_RPC_METHODS.issueFileGrant, async (raw: unknown) => {
                const parsed = TailscaleIssueFileGrantRequestSchema.safeParse(raw);
                if (!parsed.success) {
                    return { success: false as const, error: 'Invalid file grant request.', reasonCode: 'invalid-path' as const };
                }
                return tailscaleDirect.issueFileGrant(parsed.data);
            });
            this.rpcHandlerManager.registerHandler(TAILSCALE_DIRECT_RPC_METHODS.listLocalPreviews, async () => {
                return tailscaleDirect.listLocalPreviews();
            });
            this.rpcHandlerManager.registerHandler(TAILSCALE_DIRECT_RPC_METHODS.openLocalPreview, async (raw: unknown) => {
                const parsed = TailscaleLocalPreviewOpenRequestSchema.safeParse(raw);
                if (!parsed.success) {
                    return { success: false as const, error: 'Invalid localhost preview request.', reasonCode: 'invalid-port' as const };
                }
                return tailscaleDirect.openLocalPreview(parsed.data);
            });
            this.rpcHandlerManager.registerHandler(TAILSCALE_DIRECT_RPC_METHODS.closeLocalPreview, async (raw: unknown) => {
                const parsed = TailscaleLocalPreviewCloseRequestSchema.safeParse(raw);
                if (!parsed.success) {
                    return { success: false as const, error: 'Invalid close preview request.' };
                }
                return tailscaleDirect.closeLocalPreview(parsed.data);
            });
        }
    }

    private async advertiseMotionWorkbench(expectedEpoch = this.machine.daemonState?.startedAt): Promise<void> {
        if (!this.socket?.connected || !expectedEpoch) return;
        const host = this.motionWorkbench;
        await this.updateMachineMetadata(metadata => {
            if (this.motionWorkbench !== host || this.machine.daemonState?.startedAt !== expectedEpoch) return metadata ?? this.machine.metadata;
            return { ...(metadata ?? this.machine.metadata), motionWorkbench: host && this.rpcHandlerManager.hasHandler('motion-workbench')
                ? { version: 1, daemonStartedAt: expectedEpoch } : undefined,
                motionAssociationCatalog: host && this.rpcHandlerManager.hasHandler('motion-association-catalog') ? 1 : undefined };
        });
    }

    private syncResumeSessionRpcRegistration(): void {
        const method = 'resume-happy-session';

        if (this.resumeSessionHandler) {
            if (!this.rpcHandlerManager.hasHandler(method)) {
                this.rpcHandlerManager.registerHandler(method, async (params: any) => {
                    const { sessionId, model, permissionMode, effort, codexSessionGrant, expectedFailedTurn, expectedWorkerPid, restoreMetadataVersion } = params || {};

                    if (!sessionId || typeof sessionId !== 'string') {
                        throw new Error('Session ID is required');
                    }

                    const handler = this.resumeSessionHandler;
                    if (!handler) {
                        throw new Error('Resume session handler not available');
                    }

                    const result = await handler(sessionId, { model, permissionMode, effort, ...(codexSessionGrant !== undefined ? { codexSessionGrant } : {}), ...(expectedFailedTurn ? { expectedFailedTurn } : {}), ...(expectedWorkerPid ? { expectedWorkerPid } : {}), ...(Number.isSafeInteger(restoreMetadataVersion) ? { restoreMetadataVersion } : {}) });
                    switch (result.type) {
                        case 'success':
                            return { type: 'success', sessionId: result.sessionId };
                        case 'requestToApproveDirectoryCreation':
                            return result;
                        case 'error':
                            throw new Error(result.errorMessage);
                    }
                });
            }
            return;
        }

        if (this.rpcHandlerManager.hasHandler(method)) {
            this.rpcHandlerManager.unregisterHandler(method);
        }
    }

    /** Call an already-owned session through the existing encrypted relay channel. */
    async callSessionRpc<T>(sessionId: string, encryption: { encryptionKey: Uint8Array; encryptionVariant: 'legacy' | 'dataKey' }, method: string, input: unknown, timeoutMs = 30_000): Promise<T> {
        if (!this.socket?.connected) throw Object.assign(new Error('Machine relay is disconnected'), { rpcKind: 'transport' });
        let response;
        try { response = await this.socket.timeout(timeoutMs).emitWithAck('rpc-call', {
            method: `${sessionId}:${method}`,
            params: encodeBase64(encrypt(encryption.encryptionKey, encryption.encryptionVariant, input)),
        }); } catch { throw Object.assign(new Error('Session RPC transport was not confirmed'), { rpcKind: 'transport' }); }
        if (!response.ok || typeof response.result !== 'string') throw Object.assign(new Error(response.error || 'Session RPC was not confirmed'), { rpcKind: 'transport' });
        const result = decrypt(encryption.encryptionKey, encryption.encryptionVariant, decodeBase64(response.result));
        if (result && typeof result === 'object' && 'error' in result && typeof result.error === 'string') throw Object.assign(new Error(result.error), { rpcKind: 'handler' });
        return result as T;
    }

    /** One encrypted CAS for a session already authorized by the caller.
     * The server must echo exactly the submitted ciphertext at the next version;
     * conflicts, malformed receipts and timeouts never retry a stale mutation. */
    async compareAndSetSessionMetadata(sessionId: string, encryption: { encryptionKey: Uint8Array; encryptionVariant: 'legacy' | 'dataKey' },
        expectedVersion: number, metadata: Metadata, guard?: { fenceProtocolVersion: 1; conversationSource?: { sessionId: string; seq: number }; requiredDependencySourceIds?: readonly string[] }): Promise<void> {
        if (!this.socket?.connected) throw new Error('Machine relay is disconnected');
        if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 0 || expectedVersion >= Number.MAX_SAFE_INTEGER) throw new Error('Invalid session metadata version');
        const encrypted = encodeBase64(encrypt(encryption.encryptionKey, encryption.encryptionVariant, metadata));
        const historyDependencies = extractSessionHistoryDependencies(sessionId, metadata);
        const answer = await this.socket.timeout(10_000).emitWithAck('update-metadata', {
            sid: sessionId,
            expectedVersion,
            metadata: encrypted,
            historyDependencies,
            ...(guard ? {
                fenceProtocolVersion: guard.fenceProtocolVersion,
                ...(guard.conversationSource ? { conversationSource: guard.conversationSource } : {}),
                ...(guard.requiredDependencySourceIds?.length ? { requiredDependencySourceIds: [...guard.requiredDependencySourceIds] } : {}),
            } : {}),
        });
        if (!answer || answer.result !== 'success' || answer.version !== expectedVersion + 1 || answer.metadata !== encrypted) {
            throw new Error('Session metadata compare-and-set was not confirmed');
        }
    }

    /**
     * Update machine metadata
     * Currently unused, changes from the mobile client are more likely
     * for example to set a custom name.
     */
    async updateMachineMetadata(handler: (metadata: MachineMetadata | null) => MachineMetadata): Promise<void> {
        await backoff(async () => {
            const updated = handler(this.machine.metadata);

            const answer = await this.socket.emitWithAck('machine-update-metadata', {
                machineId: this.machine.id,
                metadata: encodeBase64(encrypt(this.machine.encryptionKey, this.machine.encryptionVariant, updated)),
                expectedVersion: this.machine.metadataVersion
            });

            if (answer.result === 'success') {
                this.machine.metadata = decrypt(this.machine.encryptionKey, this.machine.encryptionVariant, decodeBase64(answer.metadata));
                this.machine.metadataVersion = answer.version;
                logger.debug('[API MACHINE] Metadata updated successfully');
            } else if (answer.result === 'version-mismatch') {
                if (answer.version > this.machine.metadataVersion) {
                    this.machine.metadataVersion = answer.version;
                    this.machine.metadata = decrypt(this.machine.encryptionKey, this.machine.encryptionVariant, decodeBase64(answer.metadata));
                }
                throw new Error('Metadata version mismatch'); // Triggers retry
            }
        });
    }

    /**
     * Update daemon state (runtime info) - similar to session updateAgentState
     * Simplified without lock - relies on backoff for retry.
     * When `options.timeoutMs` is provided, enforces a hard terminable deadline across retries
     * so lost ACKs stop retrying instead of looping indefinitely in the background.
     */
    async updateDaemonState(
        handler: (state: DaemonState | null) => DaemonState,
        options?: { timeoutMs?: number },
    ): Promise<void> {
        class DaemonStateRejectedError extends Error {
            constructor(reason: string) {
                super(`Daemon state update rejected: ${reason}`);
                this.name = 'DaemonStateRejectedError';
            }
        }

        const totalTimeoutMs = options?.timeoutMs;
        const isBounded = typeof totalTimeoutMs === 'number' && Number.isFinite(totalTimeoutMs) && totalTimeoutMs > 0;

        const attempt = async (ackTimeoutMs: number): Promise<void> => {
            const updated = handler(this.machine.daemonState);
            const emitter = typeof this.socket?.timeout === 'function'
                ? this.socket.timeout(ackTimeoutMs)
                : this.socket;

            const answer = await emitter.emitWithAck('machine-update-state', {
                machineId: this.machine.id,
                daemonState: encodeBase64(encrypt(this.machine.encryptionKey, this.machine.encryptionVariant, updated)),
                expectedVersion: this.machine.daemonStateVersion
            });

            if (answer?.result === 'success') {
                this.machine.daemonState = decrypt(this.machine.encryptionKey, this.machine.encryptionVariant, decodeBase64(answer.daemonState));
                this.machine.daemonStateVersion = answer.version;
                logger.debug('[API MACHINE] Daemon state updated successfully');
            } else if (answer?.result === 'version-mismatch') {
                if (answer.version > this.machine.daemonStateVersion) {
                    this.machine.daemonStateVersion = answer.version;
                    this.machine.daemonState = decrypt(this.machine.encryptionKey, this.machine.encryptionVariant, decodeBase64(answer.daemonState));
                }
                throw new Error('Daemon state version mismatch'); // Triggers retry
            } else {
                const rawAnswer = answer as unknown as { result?: unknown; error?: unknown } | null | undefined;
                const reason = typeof rawAnswer?.error === 'string'
                    ? rawAnswer.error
                    : String(rawAnswer?.result ?? 'unknown');
                if (isBounded) {
                    throw new DaemonStateRejectedError(reason);
                }
                // Preserve legacy non-blocking completion for unbounded callers (e.g. shutdown)
                // so a persistent server rejection never loops forever inside `backoff`.
                logger.debug('[API MACHINE] Daemon state update rejected (unbounded):', reason);
            }
        };

        if (isBounded) {
            const deadline = Date.now() + totalTimeoutMs;
            let failures = 0;
            while (true) {
                const remaining = deadline - Date.now();
                if (remaining <= 0) {
                    throw new Error(`Daemon state update timed out after ${totalTimeoutMs}ms`);
                }
                try {
                    await attempt(Math.min(10_000, remaining));
                    return;
                } catch (error) {
                    if (error instanceof DaemonStateRejectedError) {
                        throw error;
                    }
                    failures++;
                    const leftAfterError = deadline - Date.now();
                    if (leftAfterError <= 0) {
                        throw error;
                    }
                    const waitMs = Math.min(leftAfterError, Math.min(1000, 250 * failures));
                    await new Promise<void>((resolve) => {
                        const timer = setTimeout(resolve, waitMs);
                        timer.unref?.();
                    });
                }
            }
        }

        await backoff(() => attempt(10_000));
    }

    private advertiseDelegation(): void {
        if ((this.delegationAvailable && (this.machine.metadata?.delegation !== 1 || this.machine.metadata?.delegationGovernance !== 1))
            || (this.delegationRolesAvailable && this.machine.metadata?.delegationRoles !== 1)
            || (this.stewardAvailable !== (this.machine.metadata?.steward === 1))
            || (this.stewardBotsAvailable !== (this.machine.metadata?.stewardBots === 1))
            || (this.stewardBotsAvailable !== (this.machine.metadata?.stewardBotSkillIsolation === 1))
            || (this.sessionAutoResumeAvailable !== (this.machine.metadata?.sessionAutoResume === 1))
            || (this.prWatchAvailable !== (this.machine.metadata?.prWatch === 1))
            || (this.workflowRunAvailable !== (this.machine.metadata?.workflowRun === 1))
            || (this.conversationInputAvailable !== (this.machine.metadata?.conversationInputDispatch === 1))
            || this.machine.metadata?.crossAgentContinuation !== undefined) {
            void this.updateMachineMetadata(metadata => {
                const { crossAgentContinuation: _retired, ...rest } = (metadata ?? this.machine.metadata ?? {}) as MachineMetadata;
                return {
                    ...rest,
                    ...(this.delegationAvailable ? { delegation: 1 as const, delegationGovernance: 1 as const } : {}),
                    ...(this.delegationRolesAvailable ? { delegationRoles: 1 as const } : {}),
                    steward: this.stewardAvailable ? 1 as const : undefined,
                    stewardBots: this.stewardBotsAvailable ? 1 as const : undefined,
                    stewardBotSkillIsolation: this.stewardBotsAvailable ? 1 as const : undefined,
                    sessionAutoResume: this.sessionAutoResumeAvailable ? 1 as const : undefined,
                    prWatch: this.prWatchAvailable ? 1 as const : undefined,
                    workflowRun: this.workflowRunAvailable ? 1 as const : undefined,
                    conversationInputDispatch: this.conversationInputAvailable ? 1 as const : undefined,
                };
            })
                .catch(error => logger.debug('[API MACHINE] Failed to advertise delegation:', error));
        }
    }

    connect() {
        const serverUrl = configuration.serverUrl.replace(/^http/, 'ws');
        logger.debug(`[API MACHINE] Connecting to ${serverUrl}`);

        this.socket = io(serverUrl, {
            transports: ['websocket'],
            auth: {
                token: this.token,
                clientType: 'machine-scoped' as const,
                machineId: this.machine.id,
                happyClient: `cli-daemon/${configuration.currentCliVersion}`
            },
            path: '/v1/updates',
            reconnection: false,
        });

        this.socket.on('connect', () => {
            logger.debug('[API MACHINE] Connected to server');
            this.advertiseDelegation();
            // Existing-machine registration returns its saved metadata. Publish
            // newly installed capabilities on connection, preserving user edits.
            if (this.scheduledRunner && (
                this.machine.metadata?.scheduledTasks !== 1
                || this.machine.metadata?.scheduledTasksGenericWebhook !== 1
                || this.machine.metadata?.scheduledTasksAntigravity !== 1
            )) {
                void this.updateMachineMetadata(metadata => ({
                    ...(metadata ?? this.machine.metadata),
                    scheduledTasks: 1,
                    scheduledTasksGenericWebhook: 1,
                    scheduledTasksAntigravity: 1,
                })).catch(error => logger.debug('[API MACHINE] Failed to advertise scheduled tasks:', error));
            }
            void this.scheduledRunner?.wake().catch(() => logger.debug('[SCHEDULED TASKS] Work recovery deferred until the next connection or event'));
            this.stopAppChatWorker?.();
            this.stopAppChatWorker = startAppChatWorker(this.token, this.machine, this.nativeSessionHooks, wake => {
                const socket=this.socket;
                const listener=(event: {type?:string;machineId?:string}|null)=>{
                    if(event?.type==='ai-service-work-available' && event.machineId===this.machine.id)wake();
                    if(event?.type==='scheduled-task-work-available' && event.machineId===this.machine.id) {
                        void this.scheduledRunner?.wake().catch(() => logger.debug('[SCHEDULED TASKS] Work delivery deferred until the next connection or event'));
                    }
                };
                socket.on('ephemeral',listener);
                return ()=>{socket.off('ephemeral',listener);};
            });

            if (this.reconnectInterval) {
                clearInterval(this.reconnectInterval);
                this.reconnectInterval = null;
            }

            const startedAt = Date.now();
            void this.updateDaemonState((state) => ({
                ...state,
                status: 'running',
                pid: process.pid,
                httpPort: this.machine.daemonState?.httpPort,
                startedAt,
            })).then(async () => {
                // Persisted metadata can outlive an upgrade. Bind its capability
                // to the connection that registered the current canvas handlers.
                if (!this.socket.connected || this.machine.daemonState?.startedAt !== startedAt) return;
                if (this.projectGoals) await this.updateMachineMetadata(metadata => ({
                    ...(metadata ?? this.machine.metadata),
                    projectCanvas: { version: 1, daemonStartedAt: startedAt, previewReceipts: true },
                    goalAssociations: this.goalAssociationsAvailable ? 1 : undefined,
                }));
                await this.advertiseMotionWorkbench(startedAt);
            }).catch(error => logger.debug('[API MACHINE] Failed to publish daemon state or canvas capability:', error));

            this.rpcHandlerManager.onSocketConnect(this.socket);
            // Registration returns saved metadata for existing machines. Announce the
            // installed capabilities only after their RPC registrations have been emitted.
            const advertiseAntigravity = this.rpcHandlerManager.hasHandler('antigravity-model-catalog')
                && this.machine.metadata?.antigravityModelCatalog !== 1;
            const advertiseAntigravityResume = this.rpcHandlerManager.hasHandler('resume-happy-session')
                && this.machine.metadata?.antigravityResume !== 1;
            const advertiseCodexModelCatalog = this.rpcHandlerManager.hasHandler('codex-model-catalog')
                && this.machine.metadata?.codexModelCatalog !== 1;
            const advertiseMachineWorkspaceFiles = this.rpcHandlerManager.hasHandler('machineWorkspaceReadFile')
                && this.rpcHandlerManager.hasHandler('machineWorkspaceListDirectory')
                && this.rpcHandlerManager.hasHandler('machineWorkspaceWriteFile')
                && this.rpcHandlerManager.hasHandler('machineRipgrep')
                && this.machine.metadata?.machineWorkspaceFiles !== 1;
            if (advertiseAntigravity || advertiseAntigravityResume || advertiseCodexModelCatalog || advertiseMachineWorkspaceFiles) {
                void this.updateMachineMetadata(metadata => ({
                    ...(metadata ?? this.machine.metadata),
                    ...(advertiseAntigravity ? { antigravityModelCatalog: 1 as const } : {}),
                    ...(advertiseAntigravityResume ? { antigravityResume: 1 as const } : {}),
                    ...(advertiseCodexModelCatalog ? { codexModelCatalog: 1 as const } : {}),
                    ...(advertiseMachineWorkspaceFiles ? { machineWorkspaceFiles: 1 as const } : {}),
                })).catch(error => logger.debug('[API MACHINE] Failed to advertise machine capabilities:', error));
            }
            this.delegationConnected?.();
            this.conversationInputConnected?.();
            this.syncResumeSessionRpcRegistration();
            this.startKeepAlive();
        });

        this.socket.on('disconnect', (reason) => {
            logger.debug(`[API MACHINE] Disconnected from server — reason: ${reason}`);
            this.stopAppChatWorker?.();
            this.stopAppChatWorker = null;
            this.rpcHandlerManager.onSocketDisconnect();
            this.stopKeepAlive();
            this.startSmartReconnect();
        });

        // Single consolidated RPC handler
        this.socket.on('rpc-request', async (data: { method: string, params: string, traceId?: string }, callback: (response: string | Uint8Array) => void) => {
            callback(await this.rpcHandlerManager.handleRequest(data));
        });

        // Handle update events from server
        this.socket.on('update', (data: Update) => {
            // Machine clients should only care about machine updates
            if (data.body.t === 'update-machine' && (data.body as UpdateMachineBody).machineId === this.machine.id) {
                // Handle machine metadata or daemon state updates from other clients (e.g., mobile app)
                const update = data.body as UpdateMachineBody;

                if (update.metadata) {
                    logger.debug('[API MACHINE] Received external metadata update');
                    this.machine.metadata = decrypt(this.machine.encryptionKey, this.machine.encryptionVariant, decodeBase64(update.metadata.value));
                    this.machine.metadataVersion = update.metadata.version;
                }

                if (update.daemonState) {
                    logger.debug('[API MACHINE] Received external daemon state update');
                    this.machine.daemonState = decrypt(this.machine.encryptionKey, this.machine.encryptionVariant, decodeBase64(update.daemonState.value));
                    this.machine.daemonStateVersion = update.daemonState.version;
                }
            } else {
                logger.debug(`[API MACHINE] Received unknown update type: ${(data.body as any).t}`);
            }
        });

        this.socket.on('connect_error', () => {
            logger.debug('[API MACHINE] Connection error', { errorCode: 'machine-socket-connect-error' });
            this.startSmartReconnect();
        });

        this.socket.io.on('error', () => {
            logger.debug('[API MACHINE] Socket error', { errorCode: 'machine-socket-error' });
            this.startSmartReconnect();
        });
    }

    private startKeepAlive() {
        this.stopKeepAlive();
        // Warm up host health snapshot immediately on connect and emit one initial heartbeat once ready
        void this.machineHealthCollector.sampleSnapshot().then((health) => {
            if (this.socket?.connected) {
                this.socket.emit('machine-alive', {
                    machineId: this.machine.id,
                    time: Date.now(),
                    health,
                });
            }
        }).catch(() => {});

        this.keepAliveInterval = setInterval(() => {
            const health = this.machineHealthCollector.getCachedSnapshot() ?? undefined;
            const payload = {
                machineId: this.machine.id,
                time: Date.now(),
                ...(health ? { health } : {}),
            };
            if (process.env.DEBUG) {
                logger.debugLargeJson(`[API MACHINE] Emitting machine-alive`, payload);
            }
            this.socket.emit('machine-alive', payload);
            this.machineHealthCollector.refreshInBackground();

            // Re-detect CLI availability and push metadata update if changed
            const newAvailability = detectCLIAvailability();
            const prev = this.lastKnownCLIAvailability;
            const newResumeSupport = detectResumeSupport();
            const prevResume = this.lastKnownResumeSupport;
            const cliAvailabilityChanged = !prev
                || prev.ask !== newAvailability.ask
                || prev.claude !== newAvailability.claude
                || prev.codex !== newAvailability.codex
                || prev.gemini !== newAvailability.gemini
                || prev.opencode !== newAvailability.opencode
                || prev.antigravity !== newAvailability.antigravity
                || prev.openclaw !== newAvailability.openclaw;
            const resumeSupportChanged = !prevResume
                || prevResume.rpcAvailable !== newResumeSupport.rpcAvailable
                || prevResume.happyAgentAuthenticated !== newResumeSupport.happyAgentAuthenticated;

            if (cliAvailabilityChanged || resumeSupportChanged) {
                this.lastKnownCLIAvailability = newAvailability;
                this.lastKnownResumeSupport = newResumeSupport;
                this.updateMachineMetadata((metadata) => {
                    const { crossAgentContinuation: _retired, ...rest } = metadata || ({} as any);
                    return {
                        ...rest,
                        magpieModelCatalog: 1,
                        ...(this.rpcHandlerManager.hasHandler('codex-model-catalog') ? { codexModelCatalog: 1 as const } : {}),
                        cliAvailability: newAvailability,
                        resumeSupport: { ...newResumeSupport, rpcAvailable: !!this.resumeSessionHandler },
                    };
                }).catch((err) => {
                    logger.debug('[API MACHINE] Failed to update machine capabilities:', err);
                });
            }
        }, 20000);
        logger.debug('[API MACHINE] Keep-alive started (20s interval)');
    }

    isConnected(): boolean {
        return this.socket?.connected === true;
    }

    private startSmartReconnect() {
        if (this.reconnectInterval) return;

        this.reconnectInterval = setInterval(() => {
            if (this.socket.connected) {
                clearInterval(this.reconnectInterval!);
                this.reconnectInterval = null;
                return;
            }
            if (!shouldReconnect()) {
                logger.debug('[API MACHINE] Still not ready to reconnect');
                return;
            }
            logger.debug('[API MACHINE] Attempting reconnect');
            this.socket.connect();
        }, 3000);

        if (shouldReconnect()) {
            logger.debug('[API MACHINE] Network up + lid open — reconnecting in 1s');
            setTimeout(() => { if (!this.socket.connected) this.socket.connect() }, 1000);
        }
    }

    private stopKeepAlive() {
        if (this.keepAliveInterval) {
            clearInterval(this.keepAliveInterval);
            this.keepAliveInterval = null;
            logger.debug('[API MACHINE] Keep-alive stopped');
        }
    }

    shutdown() {
        this.scheduledRunner?.stop();
        logger.debug('[API MACHINE] Shutting down');
        this.artifactWatcher.dispose();
        this.motionWorkbench?.dispose();
        this.motionWorkbench = undefined;
        this.projectGoals?.dispose();
        this.machineHealthCollector.dispose();
        this.stopAppChatWorker?.();
        this.stopAppChatWorker = null;
        this.stopKeepAlive();
        if (this.reconnectInterval) {
            clearInterval(this.reconnectInterval);
            this.reconnectInterval = null;
        }
        if (this.socket) {
            this.socket.close();
            logger.debug('[API MACHINE] Socket closed');
        }
    }
}
