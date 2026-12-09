import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import {
    MACOS_TAILSCALE_APP_CLI,
    parseTailscaleServeStatusJson,
    parseTailscaleStatusJson,
    resolveTailscaleCli,
    selectAvailableServePort,
    type TailscaleCommandRunner,
} from './tailscaleCli';
import { TailscaleDirectGateway, parseSingleByteRange } from './tailscaleGateway';
import { parseLsofListeningPorts } from './detectLocalPorts';
import { TailscaleDirectManager } from './tailscaleDirectManager';

const MAC_MINI_SERVE_JSON = JSON.stringify({
    TCP: {
        '443': { HTTPS: true },
        '8444': { HTTPS: true },
        '8445': { HTTPS: true },
        '8446': { HTTPS: true },
        '8447': { HTTPS: true },
        '8448': { HTTPS: true },
        '8449': { HTTPS: true },
    },
    Web: {
        'jackymac-mini-1.tailfa00b4.ts.net:443': { Handlers: { '/': { Proxy: 'http://127.0.0.1:3188' } } },
        'jackymac-mini-1.tailfa00b4.ts.net:8444': { Handlers: { '/': { Proxy: 'http://127.0.0.1:3315' } } },
        'jackymac-mini-1.tailfa00b4.ts.net:8445': { Handlers: { '/': { Proxy: 'http://127.0.0.1:17573' } } },
        'jackymac-mini-1.tailfa00b4.ts.net:8446': { Handlers: { '/': { Proxy: 'http://127.0.0.1:17910' } } },
        'jackymac-mini-1.tailfa00b4.ts.net:8447': { Handlers: { '/': { Proxy: 'http://127.0.0.1:3188' } } },
        'jackymac-mini-1.tailfa00b4.ts.net:8448': { Handlers: { '/': { Proxy: 'http://127.0.0.1:3180' } } },
        'jackymac-mini-1.tailfa00b4.ts.net:8449': { Handlers: { '/': { Proxy: 'http://127.0.0.1:4188' } } },
    },
});

const MAC_MINI_STATUS_JSON = JSON.stringify({
    BackendState: 'Running',
    MagicDNSSuffix: 'tailfa00b4.ts.net',
    CertDomains: ['jackymac-mini-1.tailfa00b4.ts.net'],
    Self: {
        HostName: 'jacky的Mac mini',
        DNSName: 'jackymac-mini-1.tailfa00b4.ts.net.',
        Online: true,
        Relay: 'hkg',
    },
    Peer: {
        a: { Online: true, CurAddr: '47.115.228.20:41641', Relay: 'hkg' },
        b: { Online: true, CurAddr: '', Relay: 'sfo' },
        c: { Online: false, CurAddr: '', Relay: 'nue' },
    },
});

describe('tailscaleCli helpers', () => {
    it('falls back to macOS Tailscale.app CLI when PATH tailscale returns 126', async () => {
        const calls: string[] = [];
        const runner: TailscaleCommandRunner = async (exe, args) => {
            calls.push(`${exe} ${args.join(' ')}`);
            if (exe === 'tailscale') return { exitCode: 126, stdout: '', stderr: 'AppTranslocation missing' };
            if (exe === MACOS_TAILSCALE_APP_CLI) return { exitCode: 0, stdout: '1.80.0', stderr: '' };
            return { exitCode: 127, stdout: '', stderr: 'not found' };
        };

        const resolved = await resolveTailscaleCli({ runner, platform: 'darwin', env: {} });
        expect(resolved).toBe(MACOS_TAILSCALE_APP_CLI);
        expect(calls[0]).toBe('tailscale version');
        expect(calls[1]).toBe(`${MACOS_TAILSCALE_APP_CLI} version`);
    });

    it('parses real Mac mini status and serve status JSON and avoids existing ports', () => {
        const status = parseTailscaleStatusJson(MAC_MINI_STATUS_JSON);
        expect(status.running).toBe(true);
        expect(status.dnsName).toBe('jackymac-mini-1.tailfa00b4.ts.net');
        expect(status.certReady).toBe(true);
        expect(status.peerLinkHint).toEqual({ directPeers: 1, relayPeers: 1, selfRelay: 'hkg' });

        const serveMap = parseTailscaleServeStatusJson(MAC_MINI_SERVE_JSON);
        expect(serveMap.size).toBe(7);
        expect(serveMap.get(8444)?.proxyTarget).toBe('http://127.0.0.1:3315');

        // Explicit preferred port 8444 owned by another service must be rejected.
        expect(selectAvailableServePort({
            serveMap,
            preferredPort: 8444,
            rangeStart: 18443,
            rangeEnd: 18449,
        })).toEqual({ ok: false, reason: 'port-conflict' });

        // Default range cleanly picks 18443 without touching 443 / 8444-8449.
        expect(selectAvailableServePort({
            serveMap,
            rangeStart: 18443,
            rangeEnd: 18449,
        })).toEqual({ ok: true, port: 18443 });
    });

    it('parses lsof listening ports while excluding infrastructure processes and daemon ports', () => {
        const sample = [
            'COMMAND   PID  USER   FD   TYPE DEVICE SIZE/OFF NODE NAME',
            'postgres  2378 jacky  7u  IPv4 0x1 0t0 TCP 127.0.0.1:5433 (LISTEN)',
            'node      2412 jacky 14u  IPv4 0x2 0t0 TCP 127.0.0.1:3000 (LISTEN)',
            'vite      9999 jacky 18u  IPv6 0x3 0t0 TCP [::1]:5173 (LISTEN)',
            'node      9000 jacky 19u  IPv4 0x4 0t0 TCP 127.0.0.1:49999 (LISTEN)',
        ].join('\n');

        const ports = parseLsofListeningPorts(sample, new Set([49999]));
        expect(ports).toEqual([
            { port: 3000, processName: 'node', address: '127.0.0.1' },
            { port: 5173, processName: 'vite', address: '[::1]' },
        ]);
    });
});

describe('TailscaleDirectGateway', () => {
    let tempDir: string | null = null;
    let gateway: TailscaleDirectGateway | null = null;

    afterEach(async () => {
        await gateway?.stop();
        gateway = null;
        if (tempDir) {
            await rm(tempDir, { recursive: true, force: true });
            tempDir = null;
        }
    });

    it('parses single byte ranges accurately', () => {
        expect(parseSingleByteRange(undefined, 100)).toEqual({ kind: 'none' });
        expect(parseSingleByteRange('bytes=0-9', 100)).toEqual({ kind: 'range', start: 0, end: 9 });
        expect(parseSingleByteRange('bytes=90-', 100)).toEqual({ kind: 'range', start: 90, end: 99 });
        expect(parseSingleByteRange('bytes=-10', 100)).toEqual({ kind: 'range', start: 90, end: 99 });
        expect(parseSingleByteRange('bytes=100-120', 100)).toEqual({ kind: 'invalid' });
        expect(parseSingleByteRange('bytes=0-5,10-15', 100)).toEqual({ kind: 'invalid' });
    });

    it('enforces Origin allowlist, PNA headers, health check, Range 206 streaming, and grant expiry', async () => {
        tempDir = await mkdtemp(join(tmpdir(), 'paws-ts-gw-'));
        const filePath = join(tempDir, 'sample.mp4');
        const payload = Buffer.from('0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ');
        await writeFile(filePath, payload);

        let nowMs = 1_700_000_000_000;
        gateway = new TailscaleDirectGateway({
            machineId: 'machine-123',
            now: () => nowMs,
        });
        const port = await gateway.start();

        // Preflight with approved origin + Private Network Access
        const preflight = await fetch(`http://127.0.0.1:${port}/v1/health`, {
            method: 'OPTIONS',
            headers: {
                Origin: 'https://47.115.228.20:8443',
                'Access-Control-Request-Private-Network': 'true',
            },
        });
        expect(preflight.status).toBe(204);
        expect(preflight.headers.get('access-control-allow-origin')).toBe('https://47.115.228.20:8443');
        expect(preflight.headers.get('access-control-allow-private-network')).toBe('true');

        // Unapproved origin is rejected
        const blocked = await fetch(`http://127.0.0.1:${port}/v1/health`, {
            headers: { Origin: 'https://evil.example' },
        });
        expect(blocked.status).toBe(403);
        expect(blocked.headers.get('access-control-allow-origin')).toBeNull();

        // Health with approved origin
        const health = await fetch(`http://127.0.0.1:${port}/v1/health`, {
            headers: { Origin: 'https://app.paws.rodeo' },
        });
        expect(health.status).toBe(200);
        expect(await health.json()).toMatchObject({ ok: true, version: 1, machineId: 'machine-123' });

        // Issue grant and stream a byte range
        const fileStat = await (await import('node:fs/promises')).stat(filePath);
        const revision = `${fileStat.dev}:${fileStat.ino}:${fileStat.size}:${fileStat.mtimeMs}:${fileStat.ctimeMs}`;
        const grant = gateway.issueFileGrant({
            resolvedPath: filePath,
            size: fileStat.size,
            mime: 'video/mp4',
            revision,
            filename: 'sample.mp4',
            ttlMs: 5_000,
        });

        const partial = await fetch(
            `http://127.0.0.1:${port}/v1/files/${grant.id}?token=${encodeURIComponent(grant.token)}`,
            {
                headers: {
                    Origin: 'https://47.115.228.20:8443',
                    Range: 'bytes=10-19',
                },
            },
        );
        expect(partial.status).toBe(206);
        expect(partial.headers.get('content-range')).toBe(`bytes 10-19/${payload.length}`);
        expect(partial.headers.get('content-type')).toBe('video/mp4');
        expect(await partial.text()).toBe('ABCDEFGHIJ');

        // Bad token rejected
        const badToken = await fetch(`http://127.0.0.1:${port}/v1/files/${grant.id}?token=wrong`);
        expect(badToken.status).toBe(403);

        // Download header
        const download = await fetch(
            `http://127.0.0.1:${port}/v1/files/${grant.id}?token=${encodeURIComponent(grant.token)}&download=1`,
        );
        expect(download.status).toBe(200);
        expect(download.headers.get('content-disposition')).toContain('attachment;');
        expect(await download.text()).toBe(payload.toString('utf8'));

        // Expired grant rejected
        nowMs += 10_000;
        const expired = await fetch(
            `http://127.0.0.1:${port}/v1/files/${grant.id}?token=${encodeURIComponent(grant.token)}`,
        );
        expect(expired.status).toBe(403);
    });
});

describe('TailscaleDirectManager lifecycle and safety', () => {
    let tempDir: string | null = null;
    let manager: TailscaleDirectManager | null = null;
    let dummyAppServer: ReturnType<typeof createServer> | null = null;

    afterEach(async () => {
        await manager?.dispose();
        manager = null;
        if (dummyAppServer) {
            await new Promise<void>((resolve) => dummyAppServer!.close(() => resolve()));
            dummyAppServer = null;
        }
        if (tempDir) {
            await rm(tempDir, { recursive: true, force: true });
            tempDir = null;
        }
    });

    it('manages gateway, file grants, localhost previews, and cleans up only Paws-owned serve rules', async () => {
        tempDir = await mkdtemp(join(tmpdir(), 'paws-ts-mgr-'));
        const sampleFile = join(tempDir, 'clip.mp4');
        await writeFile(sampleFile, Buffer.from('fake-mp4-content'));

        // Start a real local HTTP server to simulate a Mac mini dev server
        dummyAppServer = createServer((_req, res) => {
            res.end('ok');
        });
        await new Promise<void>((resolve) => dummyAppServer!.listen(0, '127.0.0.1', () => resolve()));
        const devPort = (dummyAppServer.address() as AddressInfo).port;

        // Stateful mock of tailscale serve rules starting with real Mac mini entries (443, 8444-8449)
        const serveRules = new Map<number, string>([
            [443, 'http://127.0.0.1:3188'],
            [8444, 'http://127.0.0.1:3315'],
            [8445, 'http://127.0.0.1:17573'],
        ]);
        let failServeOff = false;
        const runner: TailscaleCommandRunner = async (exe, args) => {
            if (exe === 'tailscale') return { exitCode: 126, stdout: '', stderr: 'broken wrapper' };
            if (exe !== MACOS_TAILSCALE_APP_CLI) return { exitCode: 127, stdout: '', stderr: '' };
            if (args[0] === 'version') return { exitCode: 0, stdout: '1.80.0', stderr: '' };
            if (args[0] === 'status' && args[1] === '--json') return { exitCode: 0, stdout: MAC_MINI_STATUS_JSON, stderr: '' };
            if (args[0] === 'serve' && args[1] === 'status' && args[2] === '--json') {
                const tcp: Record<string, { HTTPS: boolean }> = {};
                const web: Record<string, { Handlers: { '/': { Proxy: string } } }> = {};
                for (const [p, target] of serveRules.entries()) {
                    tcp[String(p)] = { HTTPS: true };
                    web[`jackymac-mini-1.tailfa00b4.ts.net:${p}`] = { Handlers: { '/': { Proxy: target } } };
                }
                return { exitCode: 0, stdout: JSON.stringify({ TCP: tcp, Web: web }), stderr: '' };
            }
            if (args[0] === 'serve' && args[1] === '--bg' && args[2]?.startsWith('--https=')) {
                const p = Number(args[2].slice('--https='.length));
                serveRules.set(p, args[3]!);
                return { exitCode: 0, stdout: '', stderr: '' };
            }
            if (args[0] === 'serve' && args[1]?.startsWith('--https=') && args[2] === 'off') {
                if (failServeOff) return { exitCode: 1, stdout: '', stderr: 'Tailscale temporarily unavailable' };
                const p = Number(args[1].slice('--https='.length));
                serveRules.delete(p);
                return { exitCode: 0, stdout: '', stderr: '' };
            }
            return { exitCode: 1, stdout: '', stderr: `unexpected args: ${args.join(' ')}` };
        };

        manager = new TailscaleDirectManager({
            machineId: 'mac-mini-1',
            happyHomeDir: tempDir,
            homeDirectory: tempDir,
            platform: 'darwin',
            env: {},
            runner,
        });

        // Starts disabled by default but reports detected DNS + certReady
        const initial = await manager.initialize();
        expect(initial.status).toBe('disabled');
        expect(initial.dnsName).toBe('jackymac-mini-1.tailfa00b4.ts.net');
        expect(initial.certReady).toBe(true);

        // Enable Tailscale HTTPS direct mode
        const enabled = await manager.configure({ enabled: true });
        expect(enabled.success).toBe(true);
        expect(enabled.snapshot.status).toBe('ready');
        expect(enabled.snapshot.gatewayPort).toBe(18443);
        expect(enabled.snapshot.gatewayOrigin).toBe('https://jackymac-mini-1.tailfa00b4.ts.net:18443');
        expect(serveRules.get(8444)).toBe('http://127.0.0.1:3315');
        expect(serveRules.has(18443)).toBe(true);

        // Issue file grant inside allowed root
        const grant = await manager.issueFileGrant({ path: sampleFile, scopeRoot: tempDir });
        expect(grant.success).toBe(true);
        if (grant.success) {
            expect(grant.mime).toBe('video/mp4');
            expect(grant.url).toContain('https://jackymac-mini-1.tailfa00b4.ts.net:18443/v1/files/');
        }

        // Open localhost preview for the running dev server
        const opened = await manager.openLocalPreview({ targetPort: devPort, label: 'Vite Dev' });
        expect(opened.success).toBe(true);
        if (opened.success) {
            expect(opened.preview.servePort).toBe(18450);
            expect(opened.preview.url).toBe('https://jackymac-mini-1.tailfa00b4.ts.net:18450');
            expect(serveRules.get(18450)).toBe(`http://127.0.0.1:${devPort}`);
        }

        // A failed stop remains visible and retryable instead of claiming success.
        failServeOff = true;
        expect((await manager.closeLocalPreview({ targetPort: devPort })).success).toBe(false);
        expect(manager.getSnapshot().localPreviews).toHaveLength(1);
        expect(serveRules.has(18450)).toBe(true);
        failServeOff = false;

        // Closing preview cleans up 18450 and leaves non-Paws ports intact
        const closed = await manager.closeLocalPreview({ targetPort: devPort });
        expect(closed.success).toBe(true);
        expect(serveRules.has(18450)).toBe(false);
        expect(serveRules.get(8444)).toBe('http://127.0.0.1:3315');

        // Dispose cleans up gateway serve port 18443 while preserving user's existing 443/8444/8445
        await manager.dispose();
        expect(serveRules.has(18443)).toBe(false);
        expect(serveRules.get(443)).toBe('http://127.0.0.1:3188');
        expect(serveRules.get(8444)).toBe('http://127.0.0.1:3315');
        expect(serveRules.get(8445)).toBe('http://127.0.0.1:17573');
    });

    it('preserves unknown serve mappings and their ownership record when inspection fails during disposal', async () => {
        tempDir = await mkdtemp(join(tmpdir(), 'paws-ts-cleanup-'));
        let failInspection = false;
        const disabledPorts: number[] = [];
        const serveRules = new Map<number, string>();
        const runner: TailscaleCommandRunner = async (_exe, args) => {
            if (args[0] === 'version') return { exitCode: 0, stdout: '1.80.0', stderr: '' };
            if (args[0] === 'status') return { exitCode: 0, stdout: MAC_MINI_STATUS_JSON, stderr: '' };
            if (args[0] === 'serve' && args[1] === 'status') {
                if (failInspection) return { exitCode: 1, stdout: '', stderr: 'Cannot inspect current mappings' };
                const Web = Object.fromEntries(Array.from(serveRules, ([port, target]) => [
                    `jackymac-mini-1.tailfa00b4.ts.net:${port}`, { Handlers: { '/': { Proxy: target } } },
                ]));
                return { exitCode: 0, stdout: JSON.stringify({ Web }), stderr: '' };
            }
            if (args[0] === 'serve' && args[1] === '--bg') {
                serveRules.set(Number(args[2]!.split('=')[1]), args[3]!);
                return { exitCode: 0, stdout: '', stderr: '' };
            }
            if (args[0] === 'serve' && args[2] === 'off') {
                const port = Number(args[1]!.split('=')[1]);
                disabledPorts.push(port);
                serveRules.delete(port);
                return { exitCode: 0, stdout: '', stderr: '' };
            }
            return { exitCode: 1, stdout: '', stderr: 'Unexpected command' };
        };
        manager = new TailscaleDirectManager({ machineId: 'cleanup-test', happyHomeDir: tempDir, platform: 'darwin', env: {}, runner });
        await manager.initialize();
        const enabled = await manager.configure({ enabled: true });
        expect(enabled.success).toBe(true);
        serveRules.set(enabled.snapshot.gatewayPort!, 'http://127.0.0.1:9999');
        failInspection = true;
        await manager.dispose();
        expect(disabledPorts).toEqual([]);
        expect(serveRules.get(enabled.snapshot.gatewayPort!)).toBe('http://127.0.0.1:9999');
        const config = JSON.parse(await readFile(join(tempDir, 'tailscale-direct.json'), 'utf8'));
        expect(config.lastManagedGateway).toMatchObject({ servePort: enabled.snapshot.gatewayPort });
    });
});
