import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { TailscalePeerLinkHint } from '@slopus/happy-wire';

const execFileAsync = promisify(execFile);

export const MACOS_TAILSCALE_APP_CLI = '/Applications/Tailscale.app/Contents/MacOS/Tailscale';

export interface TailscaleCommandResult {
    exitCode: number;
    stdout: string;
    stderr: string;
}

export type TailscaleCommandRunner = (
    executable: string,
    args: readonly string[],
    options?: { timeoutMs?: number },
) => Promise<TailscaleCommandResult>;

export interface TailscaleStatusInfo {
    running: boolean;
    backendState: string;
    dnsName?: string;
    certDomains: string[];
    certReady: boolean;
    peerLinkHint: TailscalePeerLinkHint;
}

export interface TailscaleServePortEntry {
    port: number;
    https: boolean;
    proxyTarget?: string;
    handlers: Record<string, { Proxy?: string; Path?: string; Text?: string }>;
}

export const defaultTailscaleRunner: TailscaleCommandRunner = async (executable, args, options) => {
    try {
        const { stdout, stderr } = await execFileAsync(executable, [...args], {
            timeout: options?.timeoutMs ?? 8_000,
            maxBuffer: 4 * 1024 * 1024,
            windowsHide: true,
        });
        return { exitCode: 0, stdout: String(stdout ?? ''), stderr: String(stderr ?? '') };
    } catch (error: any) {
        return {
            exitCode: typeof error?.code === 'number' ? error.code : 1,
            stdout: String(error?.stdout ?? ''),
            stderr: String(error?.stderr ?? error?.message ?? ''),
        };
    }
};

export function getTailscaleCliCandidates(env: NodeJS.ProcessEnv = process.env, platform: string = process.platform): string[] {
    const candidates: string[] = [];
    const custom = env.PAWS_TAILSCALE_BIN?.trim();
    if (custom) candidates.push(custom);
    candidates.push('tailscale');
    if (platform === 'darwin') {
        candidates.push(MACOS_TAILSCALE_APP_CLI, '/opt/homebrew/bin/tailscale', '/usr/local/bin/tailscale');
    } else if (platform === 'linux') {
        candidates.push('/usr/bin/tailscale', '/usr/local/bin/tailscale');
    }
    return Array.from(new Set(candidates));
}

/**
 * Probe candidate Tailscale CLI paths by actually executing `version`.
 * Checking file existence alone is insufficient on macOS (e.g. broken AppTranslocation wrappers return 126).
 */
export async function resolveTailscaleCli(options?: {
    runner?: TailscaleCommandRunner;
    env?: NodeJS.ProcessEnv;
    platform?: string;
}): Promise<string | null> {
    const runner = options?.runner ?? defaultTailscaleRunner;
    const candidates = getTailscaleCliCandidates(options?.env, options?.platform);
    for (const candidate of candidates) {
        const result = await runner(candidate, ['version'], { timeoutMs: 3_000 });
        if (result.exitCode === 0) {
            return candidate;
        }
    }
    return null;
}

export function normalizeDnsName(raw: unknown): string | undefined {
    if (typeof raw !== 'string') return undefined;
    const trimmed = raw.trim().replace(/\.$/, '');
    return trimmed.length > 0 ? trimmed : undefined;
}

export function parseTailscaleStatusJson(stdout: string): TailscaleStatusInfo {
    const parsed = JSON.parse(stdout) as Record<string, any>;
    const backendState = typeof parsed?.BackendState === 'string' ? parsed.BackendState : 'Unknown';
    const self = parsed?.Self && typeof parsed.Self === 'object' ? parsed.Self : {};
    const dnsName = normalizeDnsName(self.DNSName);
    const certDomains = Array.isArray(parsed?.CertDomains)
        ? parsed.CertDomains.map(normalizeDnsName).filter((item): item is string => !!item)
        : [];
    const certReady = !!dnsName && certDomains.some((domain) => domain.toLowerCase() === dnsName.toLowerCase());

    const peersObj = parsed?.Peer && typeof parsed.Peer === 'object' ? parsed.Peer : {};
    let directPeers = 0;
    let relayPeers = 0;
    for (const peer of Object.values<any>(peersObj)) {
        if (!peer || typeof peer !== 'object' || !peer.Online) continue;
        if (typeof peer.CurAddr === 'string' && peer.CurAddr.trim().length > 0) {
            directPeers += 1;
        } else if (typeof peer.Relay === 'string' && peer.Relay.trim().length > 0) {
            relayPeers += 1;
        }
    }
    const selfRelay = typeof self.Relay === 'string' && self.Relay.trim().length > 0 ? self.Relay.trim() : undefined;

    return {
        running: backendState === 'Running' && self.Online !== false,
        backendState,
        dnsName,
        certDomains,
        certReady,
        peerLinkHint: {
            directPeers,
            relayPeers,
            ...(selfRelay ? { selfRelay } : {}),
        },
    };
}

export function parseTailscaleServeStatusJson(stdout: string): Map<number, TailscaleServePortEntry> {
    const entries = new Map<number, TailscaleServePortEntry>();
    const trimmed = stdout.trim();
    if (!trimmed) return entries;
    const parsed = JSON.parse(trimmed) as Record<string, any>;
    if (!parsed || typeof parsed !== 'object') return entries;

    const tcp = parsed.TCP && typeof parsed.TCP === 'object' ? parsed.TCP : {};
    for (const [portKey, tcpCfg] of Object.entries<any>(tcp)) {
        const port = Number.parseInt(portKey, 10);
        if (!Number.isInteger(port) || port < 1 || port > 65535) continue;
        entries.set(port, {
            port,
            https: Boolean(tcpCfg?.HTTPS),
            handlers: {},
        });
    }

    const web = parsed.Web && typeof parsed.Web === 'object' ? parsed.Web : {};
    for (const [hostPort, webCfg] of Object.entries<any>(web)) {
        const match = /:(\d+)$/.exec(hostPort);
        if (!match) continue;
        const port = Number.parseInt(match[1]!, 10);
        if (!Number.isInteger(port) || port < 1 || port > 65535) continue;
        const existing = entries.get(port) ?? { port, https: true, handlers: {} };
        const handlers = webCfg?.Handlers && typeof webCfg.Handlers === 'object' ? webCfg.Handlers : {};
        existing.handlers = { ...existing.handlers, ...handlers };
        const rootProxy = handlers['/']?.Proxy;
        if (typeof rootProxy === 'string' && rootProxy.trim().length > 0) {
            existing.proxyTarget = rootProxy.trim();
        }
        entries.set(port, existing);
    }

    return entries;
}

export async function inspectTailscaleStatus(
    cli: string,
    runner: TailscaleCommandRunner = defaultTailscaleRunner,
): Promise<TailscaleStatusInfo> {
    const result = await runner(cli, ['status', '--json'], { timeoutMs: 8_000 });
    if (result.exitCode !== 0) {
        throw new Error(result.stderr.trim() || `tailscale status exited with code ${result.exitCode}`);
    }
    return parseTailscaleStatusJson(result.stdout);
}

export async function inspectTailscaleServe(
    cli: string,
    runner: TailscaleCommandRunner = defaultTailscaleRunner,
): Promise<Map<number, TailscaleServePortEntry>> {
    const result = await runner(cli, ['serve', 'status', '--json'], { timeoutMs: 8_000 });
    if (result.exitCode !== 0) {
        throw new Error(result.stderr.trim() || `tailscale serve status exited with code ${result.exitCode}`);
    }
    return parseTailscaleServeStatusJson(result.stdout);
}

export async function enableTailscaleHttpsServe(
    cli: string,
    httpsPort: number,
    targetUrl: string,
    runner: TailscaleCommandRunner = defaultTailscaleRunner,
): Promise<void> {
    const result = await runner(cli, ['serve', '--bg', `--https=${httpsPort}`, targetUrl], { timeoutMs: 12_000 });
    if (result.exitCode !== 0) {
        throw new Error(result.stderr.trim() || result.stdout.trim() || `tailscale serve failed (code ${result.exitCode})`);
    }
}

export async function disableTailscaleHttpsServe(
    cli: string,
    httpsPort: number,
    runner: TailscaleCommandRunner = defaultTailscaleRunner,
): Promise<void> {
    const result = await runner(cli, ['serve', `--https=${httpsPort}`, 'off'], { timeoutMs: 10_000 });
    if (result.exitCode !== 0) {
        throw new Error(result.stderr.trim() || result.stdout.trim() || `tailscale serve off failed (code ${result.exitCode})`);
    }
}

export function normalizeProxyUrl(value: string | undefined): string | undefined {
    if (!value) return undefined;
    return value.trim().replace(/\/$/, '').toLowerCase();
}

export function isServePortOwnedByExpectedTarget(
    entry: TailscaleServePortEntry | undefined,
    expectedProxyTargets: readonly string[],
): boolean {
    if (!entry) return true;
    const actual = normalizeProxyUrl(entry.proxyTarget);
    if (!actual) return false;
    return expectedProxyTargets.some((target) => normalizeProxyUrl(target) === actual);
}

export function selectAvailableServePort(options: {
    serveMap: Map<number, TailscaleServePortEntry>;
    preferredPort?: number;
    rangeStart: number;
    rangeEnd: number;
    ownedTargetsByPort?: ReadonlyMap<number, readonly string[]>;
    reservedPorts?: ReadonlySet<number>;
}): { ok: true; port: number } | { ok: false; reason: 'port-conflict' } {
    const { serveMap, preferredPort, rangeStart, rangeEnd, ownedTargetsByPort, reservedPorts } = options;

    const canUse = (port: number): boolean => {
        if (reservedPorts?.has(port)) return false;
        const existing = serveMap.get(port);
        if (!existing) return true;
        const ownedTargets = ownedTargetsByPort?.get(port);
        return Boolean(ownedTargets && ownedTargets.length > 0 && isServePortOwnedByExpectedTarget(existing, ownedTargets));
    };

    if (preferredPort !== undefined) {
        return canUse(preferredPort) ? { ok: true, port: preferredPort } : { ok: false, reason: 'port-conflict' };
    }

    for (let port = rangeStart; port <= rangeEnd; port += 1) {
        if (canUse(port)) {
            return { ok: true, port };
        }
    }

    return { ok: false, reason: 'port-conflict' };
}
