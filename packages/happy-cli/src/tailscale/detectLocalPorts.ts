import { execFile } from 'node:child_process';
import { createConnection } from 'node:net';
import { promisify } from 'node:util';
import type { TailscaleListeningPort } from '@slopus/happy-wire';

const execFileAsync = promisify(execFile);

const INFRASTRUCTURE_PORTS = new Set([
    22, 53, 88, 111, 135, 139, 445, 631, 5432, 5433, 6379, 27017,
]);

const INFRASTRUCTURE_PROCESSES = new Set([
    'postgres',
    'redis-server',
    'mysqld',
    'mongod',
    'sshd',
    'rapportd',
    'ControlCe',
    'AirPlayXP',
    'mDNSRespo',
    'Tailscale',
]);

export function parseLsofListeningPorts(
    stdout: string,
    excludePorts: ReadonlySet<number> = new Set(),
): TailscaleListeningPort[] {
    const byPort = new Map<number, TailscaleListeningPort>();
    for (const line of stdout.split(/\r?\n/u)) {
        if (!line.includes('(LISTEN)')) continue;
        const parts = line.trim().split(/\s+/u);
        if (parts.length < 9) continue;
        const processName = parts[0]!;
        if (INFRASTRUCTURE_PROCESSES.has(processName)) continue;
        const nameField = parts[parts.length - 2]!;
        const match = /^(.+):(\d+)$/.exec(nameField);
        if (!match) continue;
        const address = match[1]!;
        const port = Number.parseInt(match[2]!, 10);
        if (!Number.isInteger(port) || port < 1024 || port > 65535) continue;
        if (INFRASTRUCTURE_PORTS.has(port) || excludePorts.has(port)) continue;
        if (!byPort.has(port)) {
            byPort.set(port, {
                port,
                processName: processName.slice(0, 120),
                address: address.slice(0, 120),
            });
        }
    }
    return Array.from(byPort.values()).sort((a, b) => a.port - b.port).slice(0, 24);
}

export async function detectLocalListeningPorts(
    excludePorts: ReadonlySet<number> = new Set(),
): Promise<TailscaleListeningPort[]> {
    if (process.platform === 'win32') return [];
    try {
        const { stdout } = await execFileAsync('lsof', ['-nP', '-iTCP', '-sTCP:LISTEN'], {
            timeout: 2_500,
            maxBuffer: 2 * 1024 * 1024,
        });
        return parseLsofListeningPorts(String(stdout ?? ''), excludePorts);
    } catch {
        return [];
    }
}

export type LocalPortProbeResult =
    | { reachable: true; host: '127.0.0.1' | '[::1]' }
    | { reachable: false };

export async function probeLocalPort(port: number, timeoutMs = 800): Promise<LocalPortProbeResult> {
    const probeHost = (host: string) => new Promise<boolean>((resolve) => {
        const socket = createConnection({ host, port });
        let settled = false;
        const finish = (ok: boolean) => {
            if (settled) return;
            settled = true;
            socket.destroy();
            resolve(ok);
        };
        socket.setTimeout(timeoutMs, () => finish(false));
        socket.once('connect', () => finish(true));
        socket.once('error', () => finish(false));
    });

    if (await probeHost('127.0.0.1')) return { reachable: true, host: '127.0.0.1' };
    if (await probeHost('::1')) return { reachable: true, host: '[::1]' };
    return { reachable: false };
}
