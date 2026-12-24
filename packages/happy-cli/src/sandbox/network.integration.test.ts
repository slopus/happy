import { execFile, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { SandboxManager } from '@anthropic-ai/sandbox-runtime';
import { describe, expect, it } from 'vitest';
import { buildSandboxRuntimeConfig } from './config';

const exec = promisify(execFile);
function hasCommand(command: string): boolean {
    return spawnSync('sh', ['-c', `command -v ${command}`], { stdio: 'ignore' }).status === 0;
}

const canSandbox = process.env.HAPPY_RUN_SANDBOX_NETWORK_TESTS === '1'
    && process.platform !== 'win32' && hasCommand('rg') && hasCommand('curl')
    && (process.platform !== 'linux' || hasCommand('bwrap'));

describe('sandbox network integration', () => {
    it.skipIf(!canSandbox)('allows outbound curl in allowed network mode', async () => {
        const sessionPath = mkdtempSync(join(tmpdir(), 'happy-sandbox-network-'));
        const server = createServer((_req, res) => res.end('happy-network-ok'));
        try {
            server.listen(0, '127.0.0.1');
            await once(server, 'listening');
            const address = server.address();
            if (!address || typeof address === 'string') throw new Error('Expected a TCP listener');
            const config = buildSandboxRuntimeConfig({
                enabled: true,
                workspaceRoot: sessionPath,
                sessionIsolation: 'strict',
                customWritePaths: [],
                denyReadPaths: [],
                extraWritePaths: [],
                denyWritePaths: [],
                networkMode: 'allowed',
                allowedDomains: [],
                deniedDomains: [],
                allowLocalBinding: true,
            }, sessionPath);
            // The runtime's global initialize() always starts a Unix bridge on
            // Linux. Allowed mode needs no proxy, so pass the policy per command.
            const wrapped = await SandboxManager.wrapWithSandbox(
                `curl -qfsS --noproxy '*' --max-time 20 http://127.0.0.1:${address.port}/`,
                undefined, config,
            );
            const { stdout } = await exec('sh', ['-c', wrapped], { cwd: sessionPath, timeout: 30_000 });
            expect(stdout).toBe('happy-network-ok');
        } finally {
            server.closeAllConnections();
            await new Promise<void>(resolve => server.close(() => resolve()));
            rmSync(sessionPath, { recursive: true, force: true });
        }
    }, 60000);
});
