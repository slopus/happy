import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, isAbsolute, join, relative, sep } from 'node:path';
import { homedir } from 'node:os';
import {
    TAILSCALE_DIRECT_PROTOCOL_VERSION,
    type TailscaleConfigureRequest,
    type TailscaleConfigureResponse,
    type TailscaleDirectDaemonSnapshot,
    type TailscaleIssueFileGrantRequest,
    type TailscaleIssueFileGrantResponse,
    type TailscaleListeningPort,
    type TailscaleLocalPreview,
    type TailscaleLocalPreviewCloseRequest,
    type TailscaleLocalPreviewCloseResponse,
    type TailscaleLocalPreviewListResponse,
    type TailscaleLocalPreviewOpenRequest,
    type TailscaleLocalPreviewOpenResponse,
    type TailscaleStatusRequest,
    type TailscaleStatusResponse,
} from '@slopus/happy-wire';
import { validateMachineReadPath } from '@/modules/common/machineReadPath';
import {
    defaultTailscaleRunner,
    disableTailscaleHttpsServe,
    enableTailscaleHttpsServe,
    inspectTailscaleServe,
    inspectTailscaleStatus,
    isServePortOwnedByExpectedTarget,
    resolveTailscaleCli,
    selectAvailableServePort,
    type TailscaleCommandRunner,
    type TailscaleServePortEntry,
} from './tailscaleCli';
import { TailscaleDirectGateway } from './tailscaleGateway';
import { detectLocalListeningPorts, probeLocalPort, type LocalPortProbeResult } from './detectLocalPorts';

const MAX_LOCAL_PREVIEWS = 8;

const MIME_BY_EXT: Readonly<Record<string, string>> = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
    '.avif': 'image/avif',
    '.svg': 'image/svg+xml',
    '.ico': 'image/x-icon',
    '.mp4': 'video/mp4',
    '.m4v': 'video/mp4',
    '.webm': 'video/webm',
    '.mov': 'video/quicktime',
    '.mp3': 'audio/mpeg',
    '.wav': 'audio/wav',
    '.m4a': 'audio/mp4',
    '.ogg': 'audio/ogg',
    '.flac': 'audio/flac',
    '.aac': 'audio/aac',
    '.weba': 'audio/webm',
    '.pdf': 'application/pdf',
    '.html': 'text/html; charset=utf-8',
    '.htm': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.mjs': 'application/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.txt': 'text/plain; charset=utf-8',
    '.md': 'text/markdown; charset=utf-8',
    '.csv': 'text/csv; charset=utf-8',
    '.xml': 'application/xml; charset=utf-8',
    '.zip': 'application/zip',
};

export function inferMimeFromPath(filePath: string): string {
    const ext = extname(filePath).toLowerCase();
    return MIME_BY_EXT[ext] ?? 'application/octet-stream';
}

interface PersistedTailscaleDirectConfig {
    version: 1;
    enabled: boolean;
    preferredPort?: number;
    lastManagedGateway?: {
        servePort: number;
        localPort: number;
    };
    lastManagedPreviews?: Array<{
        servePort: number;
        targetPort: number;
        targetUrl?: string;
    }>;
}

export interface TailscaleDirectManagerOptions {
    machineId: string;
    happyHomeDir: string;
    variant?: 'stable' | 'dev';
    homeDirectory?: string;
    runner?: TailscaleCommandRunner;
    env?: NodeJS.ProcessEnv;
    platform?: string;
    detectPorts?: (excludePorts: ReadonlySet<number>) => Promise<TailscaleListeningPort[]>;
    probePort?: (port: number) => Promise<LocalPortProbeResult>;
    resolveSessionWorkingDirectory?: (sessionId: string) => string | undefined;
    getExcludedPorts?: () => readonly number[];
    onSnapshotChange?: (snapshot: TailscaleDirectDaemonSnapshot) => Promise<void> | void;
    now?: () => number;
}

interface ManagedLocalPreviewRecord {
    preview: TailscaleLocalPreview;
    targetUrl: string;
}

export class TailscaleDirectManager {
    private readonly machineId: string;
    private readonly configPath: string;
    private readonly homeDirectory: string;
    private readonly runner: TailscaleCommandRunner;
    private readonly env: NodeJS.ProcessEnv;
    private readonly platform: string;
    private readonly detectPorts: (excludePorts: ReadonlySet<number>) => Promise<TailscaleListeningPort[]>;
    private readonly probePort: (port: number) => Promise<LocalPortProbeResult>;
    private readonly resolveSessionWorkingDirectory: (sessionId: string) => string | undefined;
    private readonly getExcludedPorts: () => readonly number[];
    private readonly onSnapshotChange: (snapshot: TailscaleDirectDaemonSnapshot) => Promise<void> | void;
    private readonly now: () => number;
    private readonly gatewayPortRange: readonly [number, number];
    private readonly previewPortRange: readonly [number, number];
    private readonly gateway: TailscaleDirectGateway;

    private config: PersistedTailscaleDirectConfig = { version: 1, enabled: false };
    private cliPath: string | null = null;
    private managedGatewayServePort: number | null = null;
    private managedGatewayLocalPort: number | null = null;
    private readonly managedPreviews = new Map<string, ManagedLocalPreviewRecord>();
    private snapshot: TailscaleDirectDaemonSnapshot;
    private opQueue: Promise<unknown> = Promise.resolve();
    private disposed = false;

    constructor(options: TailscaleDirectManagerOptions) {
        this.machineId = options.machineId;
        this.configPath = join(options.happyHomeDir, 'tailscale-direct.json');
        this.homeDirectory = options.homeDirectory ?? homedir();
        this.runner = options.runner ?? defaultTailscaleRunner;
        this.env = options.env ?? process.env;
        this.platform = options.platform ?? process.platform;
        this.detectPorts = options.detectPorts ?? detectLocalListeningPorts;
        this.probePort = options.probePort ?? probeLocalPort;
        this.resolveSessionWorkingDirectory = options.resolveSessionWorkingDirectory ?? (() => undefined);
        this.getExcludedPorts = options.getExcludedPorts ?? (() => []);
        this.onSnapshotChange = options.onSnapshotChange ?? (() => {});
        this.now = options.now ?? (() => Date.now());

        const isDev = (options.variant ?? (this.env.HAPPY_VARIANT === 'dev' ? 'dev' : 'stable')) === 'dev';
        this.gatewayPortRange = isDev ? [19443, 19449] : [18443, 18449];
        this.previewPortRange = isDev ? [19450, 19489] : [18450, 18489];

        this.gateway = new TailscaleDirectGateway({
            machineId: this.machineId,
            getGatewayOrigin: () => this.snapshot.gatewayOrigin,
            now: this.now,
        });

        this.snapshot = {
            version: TAILSCALE_DIRECT_PROTOCOL_VERSION,
            enabled: false,
            status: 'disabled',
            localPreviews: [],
            updatedAt: this.now(),
        };
    }

    getSnapshot(): TailscaleDirectDaemonSnapshot {
        return this.snapshot;
    }

    private serialize<T>(fn: () => Promise<T>): Promise<T> {
        const next = this.opQueue.then(fn, fn);
        this.opQueue = next.then(() => undefined, () => undefined);
        return next;
    }

    private async loadConfig(): Promise<void> {
        try {
            const raw = await readFile(this.configPath, 'utf8');
            const parsed = JSON.parse(raw) as Partial<PersistedTailscaleDirectConfig>;
            this.config = {
                version: 1,
                enabled: Boolean(parsed.enabled),
                ...(typeof parsed.preferredPort === 'number' && Number.isInteger(parsed.preferredPort)
                    ? { preferredPort: parsed.preferredPort }
                    : {}),
                ...(parsed.lastManagedGateway ? { lastManagedGateway: parsed.lastManagedGateway } : {}),
                ...(Array.isArray(parsed.lastManagedPreviews) ? { lastManagedPreviews: parsed.lastManagedPreviews } : {}),
            };
        } catch {
            const envEnable = this.env.PAWS_TAILSCALE_DIRECT === '1' || this.env.PAWS_TAILSCALE_DIRECT === 'true';
            this.config = { version: 1, enabled: envEnable };
        }
    }

    private async saveConfig(): Promise<void> {
        const nextConfig: PersistedTailscaleDirectConfig = {
            version: 1,
            enabled: this.config.enabled,
            ...(this.config.preferredPort !== undefined ? { preferredPort: this.config.preferredPort } : {}),
            ...(this.managedGatewayServePort !== null && this.managedGatewayLocalPort !== null
                ? { lastManagedGateway: { servePort: this.managedGatewayServePort, localPort: this.managedGatewayLocalPort } }
                : {}),
            ...(this.managedPreviews.size > 0
                ? {
                    lastManagedPreviews: Array.from(this.managedPreviews.values()).map((record) => ({
                        servePort: record.preview.servePort,
                        targetPort: record.preview.targetPort,
                        targetUrl: record.targetUrl,
                    })),
                }
                : {}),
        };
        this.config = nextConfig;
        try {
            await mkdir(dirname(this.configPath), { recursive: true });
            await writeFile(this.configPath, JSON.stringify(nextConfig, null, 2), { mode: 0o600 });
        } catch {
            // Persisting preference is best-effort and must not crash the daemon.
        }
    }

    private async publishSnapshot(next: TailscaleDirectDaemonSnapshot): Promise<TailscaleDirectDaemonSnapshot> {
        this.snapshot = {
            ...next,
            localPreviews: Array.from(this.managedPreviews.values(), (record) => record.preview),
            updatedAt: this.now(),
        };
        await this.onSnapshotChange(this.snapshot);
        return this.snapshot;
    }

    async initialize(): Promise<TailscaleDirectDaemonSnapshot> {
        return this.serialize(async () => {
            await this.loadConfig();
            return this.reconcileInternal();
        });
    }

    async getStatus(request?: TailscaleStatusRequest): Promise<TailscaleStatusResponse> {
        return this.serialize(async () => {
            if (request?.refresh || this.snapshot.status !== 'ready') {
                const snapshot = await this.reconcileInternal();
                return { success: true, snapshot };
            }
            const cli = this.cliPath ?? await resolveTailscaleCli({
                runner: this.runner,
                env: this.env,
                platform: this.platform,
            });
            if (!cli) {
                const snapshot = await this.reconcileInternal();
                return { success: true, snapshot };
            }
            try {
                const status = await inspectTailscaleStatus(cli, this.runner);
                const snapshot = await this.publishSnapshot({
                    ...this.snapshot,
                    dnsName: status.dnsName ?? this.snapshot.dnsName,
                    certReady: status.certReady,
                    peerLinkHint: status.peerLinkHint,
                });
                return { success: true, snapshot };
            } catch {
                const snapshot = await this.reconcileInternal();
                return { success: true, snapshot };
            }
        });
    }

    async configure(request: TailscaleConfigureRequest): Promise<TailscaleConfigureResponse> {
        return this.serialize(async () => {
            this.config.enabled = request.enabled;
            if (request.preferredPort !== undefined) {
                this.config.preferredPort = request.preferredPort;
            }
            await this.saveConfig();
            const snapshot = await this.reconcileInternal();
            return {
                success: !request.enabled || snapshot.status === 'ready',
                snapshot,
                ...(request.enabled && snapshot.status !== 'ready' && snapshot.errorMessage
                    ? { error: snapshot.errorMessage }
                    : {}),
            };
        });
    }

    private async reconcileInternal(): Promise<TailscaleDirectDaemonSnapshot> {
        if (this.disposed) return this.snapshot;

        const cli = await resolveTailscaleCli({
            runner: this.runner,
            env: this.env,
            platform: this.platform,
        });
        this.cliPath = cli;

        if (!cli) {
            await this.teardownRuntime(false);
            return this.publishSnapshot({
                version: TAILSCALE_DIRECT_PROTOCOL_VERSION,
                enabled: this.config.enabled,
                status: this.config.enabled ? 'unavailable' : 'disabled',
                reasonCode: 'cli-not-found',
                errorMessage: 'Tailscale CLI was not found on this machine.',
                localPreviews: [],
                updatedAt: this.now(),
            });
        }

        let statusInfo;
        try {
            statusInfo = await inspectTailscaleStatus(cli, this.runner);
        } catch (error) {
            await this.teardownRuntime(false);
            return this.publishSnapshot({
                version: TAILSCALE_DIRECT_PROTOCOL_VERSION,
                enabled: this.config.enabled,
                status: this.config.enabled ? 'unavailable' : 'disabled',
                reasonCode: 'not-running',
                errorMessage: error instanceof Error ? error.message : 'Unable to query Tailscale status.',
                localPreviews: [],
                updatedAt: this.now(),
            });
        }

        if (!statusInfo.running) {
            await this.teardownRuntime(false);
            return this.publishSnapshot({
                version: TAILSCALE_DIRECT_PROTOCOL_VERSION,
                enabled: this.config.enabled,
                status: this.config.enabled ? 'unavailable' : 'disabled',
                reasonCode: 'not-running',
                errorMessage: `Tailscale backend state is ${statusInfo.backendState}.`,
                dnsName: statusInfo.dnsName,
                certReady: statusInfo.certReady,
                peerLinkHint: statusInfo.peerLinkHint,
                localPreviews: [],
                updatedAt: this.now(),
            });
        }

        if (!this.config.enabled) {
            await this.teardownRuntime(true);
            return this.publishSnapshot({
                version: TAILSCALE_DIRECT_PROTOCOL_VERSION,
                enabled: false,
                status: 'disabled',
                dnsName: statusInfo.dnsName,
                certReady: statusInfo.certReady,
                peerLinkHint: statusInfo.peerLinkHint,
                localPreviews: [],
                updatedAt: this.now(),
            });
        }

        if (!statusInfo.dnsName) {
            await this.teardownRuntime(true);
            return this.publishSnapshot({
                version: TAILSCALE_DIRECT_PROTOCOL_VERSION,
                enabled: true,
                status: 'unavailable',
                reasonCode: 'no-dns-name',
                errorMessage: 'Tailscale MagicDNS name is unavailable for this device.',
                certReady: false,
                peerLinkHint: statusInfo.peerLinkHint,
                localPreviews: [],
                updatedAt: this.now(),
            });
        }

        if (!statusInfo.certReady) {
            await this.teardownRuntime(true);
            return this.publishSnapshot({
                version: TAILSCALE_DIRECT_PROTOCOL_VERSION,
                enabled: true,
                status: 'needs-https',
                reasonCode: 'https-cert-disabled',
                errorMessage: 'Enable MagicDNS and HTTPS Certificates in Tailscale Admin DNS settings.',
                dnsName: statusInfo.dnsName,
                certReady: false,
                peerLinkHint: statusInfo.peerLinkHint,
                localPreviews: [],
                updatedAt: this.now(),
            });
        }

        let serveMap: Map<number, TailscaleServePortEntry>;
        try {
            serveMap = await inspectTailscaleServe(cli, this.runner);
        } catch (error) {
            return this.publishSnapshot({
                version: TAILSCALE_DIRECT_PROTOCOL_VERSION,
                enabled: true,
                status: 'error',
                reasonCode: 'serve-failed',
                errorMessage: error instanceof Error ? error.message : 'Unable to read Tailscale serve configuration.',
                dnsName: statusInfo.dnsName,
                certReady: true,
                peerLinkHint: statusInfo.peerLinkHint,
                localPreviews: [],
                updatedAt: this.now(),
            });
        }

        // Clean up stale previews left over from a previous crashed daemon run only when still owned by our recorded targets.
        await this.cleanupStalePreviousPreviews(cli, serveMap);

        let localPort: number;
        try {
            localPort = await this.gateway.start();
        } catch (error) {
            return this.publishSnapshot({
                version: TAILSCALE_DIRECT_PROTOCOL_VERSION,
                enabled: true,
                status: 'error',
                reasonCode: 'gateway-failed',
                errorMessage: error instanceof Error ? error.message : 'Failed to start local Tailscale gateway.',
                dnsName: statusInfo.dnsName,
                certReady: true,
                peerLinkHint: statusInfo.peerLinkHint,
                localPreviews: [],
                updatedAt: this.now(),
            });
        }

        const ownedTargets = new Map<number, string[]>();
        if (this.managedGatewayServePort !== null && this.managedGatewayLocalPort !== null) {
            ownedTargets.set(this.managedGatewayServePort, [`http://127.0.0.1:${this.managedGatewayLocalPort}`]);
        }
        if (this.config.lastManagedGateway) {
            const list = ownedTargets.get(this.config.lastManagedGateway.servePort) ?? [];
            list.push(`http://127.0.0.1:${this.config.lastManagedGateway.localPort}`);
            ownedTargets.set(this.config.lastManagedGateway.servePort, list);
        }

        const previewPorts = new Set<number>(Array.from(this.managedPreviews.values(), (record) => record.preview.servePort));
        const chosen = selectAvailableServePort({
            serveMap,
            preferredPort: this.config.preferredPort,
            rangeStart: this.gatewayPortRange[0],
            rangeEnd: this.gatewayPortRange[1],
            ownedTargetsByPort: ownedTargets,
            reservedPorts: previewPorts,
        });

        if (!chosen.ok) {
            return this.publishSnapshot({
                version: TAILSCALE_DIRECT_PROTOCOL_VERSION,
                enabled: true,
                status: 'error',
                reasonCode: 'port-conflict',
                errorMessage: this.config.preferredPort
                    ? `Tailscale HTTPS port ${this.config.preferredPort} is already used by another service.`
                    : `No free Tailscale HTTPS port in ${this.gatewayPortRange[0]}-${this.gatewayPortRange[1]}.`,
                dnsName: statusInfo.dnsName,
                certReady: true,
                peerLinkHint: statusInfo.peerLinkHint,
                localPreviews: [],
                updatedAt: this.now(),
            });
        }

        const previousGatewayServePort = this.managedGatewayServePort;
        const previousGatewayLocalPort = this.managedGatewayLocalPort;
        const targetUrl = `http://127.0.0.1:${localPort}`;

        // Avoid redundant tailscale serve mutations if already mapped to the exact current local port.
        const currentEntry = serveMap.get(chosen.port);
        const alreadyMapped = currentEntry && isServePortOwnedByExpectedTarget(currentEntry, [targetUrl]);
        if (!alreadyMapped) {
            try {
                await enableTailscaleHttpsServe(cli, chosen.port, targetUrl, this.runner);
            } catch (error) {
                return this.publishSnapshot({
                    version: TAILSCALE_DIRECT_PROTOCOL_VERSION,
                    enabled: true,
                    status: 'error',
                    reasonCode: 'serve-failed',
                    errorMessage: error instanceof Error ? error.message : 'Failed to configure Tailscale HTTPS serve.',
                    dnsName: statusInfo.dnsName,
                    certReady: true,
                    peerLinkHint: statusInfo.peerLinkHint,
                    localPreviews: [],
                    updatedAt: this.now(),
                });
            }
        }

        if (
            previousGatewayServePort !== null &&
            previousGatewayServePort !== chosen.port &&
            previousGatewayLocalPort !== null
        ) {
            const oldEntry = serveMap.get(previousGatewayServePort);
            if (oldEntry && isServePortOwnedByExpectedTarget(oldEntry, [`http://127.0.0.1:${previousGatewayLocalPort}`])) {
                await disableTailscaleHttpsServe(cli, previousGatewayServePort, this.runner).catch(() => {});
            }
        }

        this.managedGatewayServePort = chosen.port;
        this.managedGatewayLocalPort = localPort;
        await this.saveConfig();

        const gatewayOrigin = `https://${statusInfo.dnsName}:${chosen.port}`;
        return this.publishSnapshot({
            version: TAILSCALE_DIRECT_PROTOCOL_VERSION,
            enabled: true,
            status: 'ready',
            dnsName: statusInfo.dnsName,
            gatewayOrigin,
            gatewayPort: chosen.port,
            localPort,
            certReady: true,
            serveManagedByPaws: true,
            peerLinkHint: statusInfo.peerLinkHint,
            localPreviews: Array.from(this.managedPreviews.values(), (record) => record.preview),
            updatedAt: this.now(),
        });
    }

    private async cleanupStalePreviousPreviews(
        cli: string,
        serveMap: Map<number, TailscaleServePortEntry>,
    ): Promise<void> {
        const recorded = this.config.lastManagedPreviews;
        if (!recorded || recorded.length === 0 || this.managedPreviews.size > 0) return;
        for (const stale of recorded) {
            const entry = serveMap.get(stale.servePort);
            const expectedTargets = stale.targetUrl
                ? [stale.targetUrl]
                : [`http://127.0.0.1:${stale.targetPort}`, `http://[::1]:${stale.targetPort}`];
            if (entry && isServePortOwnedByExpectedTarget(entry, expectedTargets)) {
                await disableTailscaleHttpsServe(cli, stale.servePort, this.runner).catch(() => {});
                serveMap.delete(stale.servePort);
            }
        }
        this.config.lastManagedPreviews = undefined;
    }

    async issueFileGrant(request: TailscaleIssueFileGrantRequest): Promise<TailscaleIssueFileGrantResponse> {
        if (!this.snapshot.enabled || this.snapshot.status !== 'ready' || !this.snapshot.gatewayOrigin) {
            return {
                success: false,
                error: 'Tailscale direct gateway is not ready on this machine.',
                reasonCode: this.snapshot.enabled ? 'not-ready' : 'disabled',
            };
        }

        const workingDirectory =
            request.workingDirectory ??
            (request.sessionId ? this.resolveSessionWorkingDirectory(request.sessionId) : undefined) ??
            this.homeDirectory;

        const validation = await validateMachineReadPath(request.path, workingDirectory, this.homeDirectory);
        if (!validation.valid || !validation.resolvedPath) {
            return {
                success: false,
                error: validation.error ?? 'Access denied for requested file path.',
                reasonCode: 'invalid-path',
            };
        }

        if (request.scopeRoot !== undefined) {
            const scope = await validateMachineReadPath(request.scopeRoot, workingDirectory, this.homeDirectory);
            if (!scope.valid || !scope.resolvedPath) {
                return {
                    success: false,
                    error: scope.error ?? 'Invalid preview scope root.',
                    reasonCode: 'outside-scope',
                };
            }
            const rel = relative(scope.resolvedPath, validation.resolvedPath);
            if (isAbsolute(rel) || rel === '..' || rel.startsWith(`..${sep}`)) {
                return {
                    success: false,
                    error: 'Requested file is outside the allowed scope root.',
                    reasonCode: 'outside-scope',
                };
            }
        }

        let fileStat;
        try {
            fileStat = await stat(validation.resolvedPath);
        } catch (error) {
            return {
                success: false,
                error: error instanceof Error ? error.message : 'Unable to inspect requested file.',
                reasonCode: 'invalid-path',
            };
        }

        if (!fileStat.isFile()) {
            return {
                success: false,
                error: 'Requested path is not a regular file.',
                reasonCode: 'not-file',
            };
        }

        const revision = `${fileStat.dev}:${fileStat.ino}:${fileStat.size}:${fileStat.mtimeMs}:${fileStat.ctimeMs}`;
        const mime = inferMimeFromPath(validation.resolvedPath);
        const filename = basename(validation.resolvedPath);
        const grant = this.gateway.issueFileGrant({
            resolvedPath: validation.resolvedPath,
            size: fileStat.size,
            mime,
            revision,
            filename,
        });

        const baseUrl = `${this.snapshot.gatewayOrigin}/v1/files/${grant.id}?token=${encodeURIComponent(grant.token)}`;
        return {
            success: true,
            url: baseUrl,
            downloadUrl: `${baseUrl}&download=1`,
            size: grant.size,
            mime: grant.mime,
            revision: grant.revision,
            filename: grant.filename,
            expiresAt: grant.expiresAt,
        };
    }

    async listLocalPreviews(): Promise<TailscaleLocalPreviewListResponse> {
        const exclude = new Set<number>(this.getExcludedPorts());
        if (this.gateway.localPort !== null) exclude.add(this.gateway.localPort);
        const listeningPorts = await this.detectPorts(exclude);
        return {
            success: true,
            previews: Array.from(this.managedPreviews.values(), (record) => record.preview),
            listeningPorts,
        };
    }

    async openLocalPreview(request: TailscaleLocalPreviewOpenRequest): Promise<TailscaleLocalPreviewOpenResponse> {
        return this.serialize(async () => {
            if (!this.snapshot.enabled || this.snapshot.status !== 'ready' || !this.snapshot.dnsName || !this.cliPath) {
                return {
                    success: false,
                    error: 'Enable Tailscale HTTPS direct mode on this machine before opening localhost previews.',
                    reasonCode: this.snapshot.enabled ? 'not-ready' : 'disabled',
                };
            }

            if (this.gateway.localPort === request.targetPort || this.getExcludedPorts().includes(request.targetPort)) {
                return {
                    success: false,
                    error: `Port ${request.targetPort} is reserved for internal Paws daemon traffic.`,
                    reasonCode: 'invalid-port',
                };
            }

            for (const existing of this.managedPreviews.values()) {
                if (existing.preview.targetPort === request.targetPort) {
                    if (request.label && request.label !== existing.preview.label) {
                        const updated = { ...existing.preview, label: request.label };
                        this.managedPreviews.set(existing.preview.id, { ...existing, preview: updated });
                        const snapshot = await this.publishSnapshot(this.snapshot);
                        return { success: true, preview: updated, snapshot };
                    }
                    return { success: true, preview: existing.preview, snapshot: this.snapshot };
                }
            }

            if (this.managedPreviews.size >= MAX_LOCAL_PREVIEWS) {
                return {
                    success: false,
                    error: `Maximum of ${MAX_LOCAL_PREVIEWS} active localhost previews reached. Close an existing preview first.`,
                    reasonCode: 'limit-reached',
                };
            }

            const probe = await this.probePort(request.targetPort);
            if (!probe.reachable) {
                return {
                    success: false,
                    error: `No local service is currently listening on localhost:${request.targetPort}.`,
                    reasonCode: 'target-unreachable',
                };
            }

            let serveMap: Map<number, TailscaleServePortEntry>;
            try {
                serveMap = await inspectTailscaleServe(this.cliPath, this.runner);
            } catch (error) {
                return {
                    success: false,
                    error: error instanceof Error ? error.message : 'Unable to inspect Tailscale serve ports.',
                    reasonCode: 'serve-failed',
                };
            }

            const reservedPorts = new Set<number>();
            if (this.managedGatewayServePort !== null) reservedPorts.add(this.managedGatewayServePort);
            for (const record of this.managedPreviews.values()) reservedPorts.add(record.preview.servePort);

            const chosen = selectAvailableServePort({
                serveMap,
                preferredPort: request.preferredServePort,
                rangeStart: this.previewPortRange[0],
                rangeEnd: this.previewPortRange[1],
                reservedPorts,
            });
            if (!chosen.ok) {
                return {
                    success: false,
                    error: request.preferredServePort
                        ? `Tailscale HTTPS port ${request.preferredServePort} is already in use.`
                        : `No free Tailscale preview ports remain in ${this.previewPortRange[0]}-${this.previewPortRange[1]}.`,
                    reasonCode: 'port-conflict',
                };
            }

            const targetUrl = `http://${probe.host}:${request.targetPort}`;
            try {
                await enableTailscaleHttpsServe(this.cliPath, chosen.port, targetUrl, this.runner);
            } catch (error) {
                return {
                    success: false,
                    error: error instanceof Error ? error.message : 'Failed to expose localhost service over Tailscale.',
                    reasonCode: 'serve-failed',
                };
            }

            const preview: TailscaleLocalPreview = {
                id: `local-${request.targetPort}-${chosen.port}`,
                targetPort: request.targetPort,
                servePort: chosen.port,
                url: `https://${this.snapshot.dnsName}:${chosen.port}`,
                ...(request.label ? { label: request.label } : {}),
                createdAt: this.now(),
            };
            this.managedPreviews.set(preview.id, { preview, targetUrl });
            await this.saveConfig();
            const snapshot = await this.publishSnapshot(this.snapshot);
            return { success: true, preview, snapshot };
        });
    }

    async closeLocalPreview(request: TailscaleLocalPreviewCloseRequest): Promise<TailscaleLocalPreviewCloseResponse> {
        return this.serialize(async () => {
            let match: ManagedLocalPreviewRecord | undefined;
            if (request.id) {
                match = this.managedPreviews.get(request.id);
            } else {
                for (const record of this.managedPreviews.values()) {
                    if (
                        (request.targetPort !== undefined && record.preview.targetPort === request.targetPort) ||
                        (request.servePort !== undefined && record.preview.servePort === request.servePort)
                    ) {
                        match = record;
                        break;
                    }
                }
            }

            if (!match) {
                return { success: true, closed: false, snapshot: this.snapshot };
            }

            if (this.cliPath) {
                try {
                    const serveMap = await inspectTailscaleServe(this.cliPath, this.runner);
                    const entry = serveMap.get(match.preview.servePort);
                    if (entry && isServePortOwnedByExpectedTarget(entry, [match.targetUrl])) {
                        await disableTailscaleHttpsServe(this.cliPath, match.preview.servePort, this.runner);
                    }
                } catch (error) {
                    return {
                        success: false,
                        error: error instanceof Error ? error.message : 'Failed to stop localhost preview.',
                    };
                }
            }

            this.managedPreviews.delete(match.preview.id);
            await this.saveConfig();
            const snapshot = await this.publishSnapshot(this.snapshot);
            return { success: true, closed: true, snapshot };
        });
    }

    private async teardownRuntime(disableServeMappings: boolean): Promise<void> {
        const cli = this.cliPath;
        const gatewayServePort = this.managedGatewayServePort;
        const gatewayLocalPort = this.managedGatewayLocalPort;
        const previews = Array.from(this.managedPreviews.values());

        // Keep the ownership record when Tailscale cannot be inspected. A later
        // explicit refresh or daemon startup can safely reconcile it.
        if ((!disableServeMappings || !cli) && (gatewayServePort !== null || previews.length > 0)) {
            await this.gateway.stop();
            return;
        }

        let cleanupFailed = false;
        if (disableServeMappings && cli && (gatewayServePort !== null || previews.length > 0)) {
            let serveMap: Map<number, TailscaleServePortEntry> | null = null;
            try {
                serveMap = await inspectTailscaleServe(cli, this.runner);
            } catch {
                await this.gateway.stop();
                return;
            }
            if (gatewayServePort !== null && gatewayLocalPort !== null) {
                const entry = serveMap?.get(gatewayServePort);
                if (entry && isServePortOwnedByExpectedTarget(entry, [`http://127.0.0.1:${gatewayLocalPort}`])) {
                    await disableTailscaleHttpsServe(cli, gatewayServePort, this.runner).catch(() => { cleanupFailed = true; });
                }
            }
            for (const record of previews) {
                const entry = serveMap?.get(record.preview.servePort);
                if (entry && isServePortOwnedByExpectedTarget(entry, [record.targetUrl])) {
                    await disableTailscaleHttpsServe(cli, record.preview.servePort, this.runner).catch(() => { cleanupFailed = true; });
                }
            }
        }

        await this.gateway.stop();
        if (cleanupFailed) return;
        this.managedGatewayServePort = null;
        this.managedGatewayLocalPort = null;
        this.managedPreviews.clear();
        await this.saveConfig();
    }

    async dispose(): Promise<void> {
        return this.serialize(async () => {
            if (this.disposed) return;
            this.disposed = true;
            await this.teardownRuntime(true);
        });
    }
}
