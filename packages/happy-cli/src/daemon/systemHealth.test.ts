import { describe, expect, it, vi } from 'vitest';
import {
    adjustEventLoopLagMs,
    createMachineHealthCollector,
    parseDarwinSwapUsage,
    parseDarwinVmStatAvailableBytes,
    parseElapsedTimeSec,
    parseLinuxMemInfo,
    parsePsOutput,
    summarizeProcessRows,
} from './systemHealth';

describe('daemon systemHealth parsers and collector', () => {
    it('parses macOS vm.swapusage (dot and comma locales) and Activity Monitor vm_stat', () => {
        const swap = parseDarwinSwapUsage('total = 25600.00M  used = 23310.25M  free = 2289.75M  (encrypted)');
        expect(swap).toEqual({
            totalBytes: Math.round(25600 * 1024 * 1024),
            usedBytes: Math.round(23310.25 * 1024 * 1024),
        });
        const commaSwap = parseDarwinSwapUsage('total = 8192,00M  used = 4096,50M  free = 4095,50M');
        expect(commaSwap).toEqual({
            totalBytes: Math.round(8192 * 1024 * 1024),
            usedBytes: Math.round(4096.5 * 1024 * 1024),
        });
        expect(parseDarwinSwapUsage('invalid')).toBeNull();

        const memTotal = 24 * 1024 ** 3;
        const vmStatActivityMonitor = [
            'Mach Virtual Memory Statistics: (page size of 16384 bytes)',
            'Pages free:                               10000.',
            'Pages active:                            400000.',
            'Pages inactive:                          200000.',
            'Pages speculative:                         5000.',
            'Pages purgeable:                          50000.',
            'Anonymous pages:                         700000.',
            'Pages wired down:                        200000.',
            'Pages occupied by compressor:            150000.',
        ].join('\n');
        // used = (700000 - 50000 + 200000 + 150000) * 16384 = 1,000,000 * 16384
        expect(parseDarwinVmStatAvailableBytes(vmStatActivityMonitor, memTotal)).toBe(memTotal - 1_000_000 * 16384);

        // Fallback when modern anonymous/compressor counters are absent (no purgeable double-count)
        const vmStatLegacy = [
            'Mach Virtual Memory Statistics: (page size of 16384 bytes)',
            'Pages free:                               10000.',
            'Pages inactive:                          200000.',
            'Pages speculative:                         5000.',
            'Pages purgeable:                          15000.',
        ].join('\n');
        expect(parseDarwinVmStatAvailableBytes(vmStatLegacy)).toBe((10000 + 200000 + 5000) * 16384);
    });

    it('parses Linux /proc/meminfo accurately', () => {
        const meminfo = [
            'MemTotal:       16384000 kB',
            'MemFree:         1000000 kB',
            'MemAvailable:    8192000 kB',
            'SwapTotal:       4096000 kB',
            'SwapFree:        3096000 kB',
        ].join('\n');
        expect(parseLinuxMemInfo(meminfo)).toEqual({
            memTotalBytes: 16384000 * 1024,
            memAvailableBytes: 8192000 * 1024,
            swapTotalBytes: 4096000 * 1024,
            swapUsedBytes: 1000000 * 1024,
        });
    });

    it('detects workers with spaces in path, flags orphan workers AND their provider children as untracked, and strips raw args', () => {
        expect(parseElapsedTimeSec('05:12')).toBe(312);
        expect(parseElapsedTimeSec('02:03:04')).toBe(7384);
        expect(parseElapsedTimeSec('3-01:00:05')).toBe(3 * 86400 + 3605);

        const psSample = [
            ' 5707     1 420000 00:15:12 /Users/jacky/.nvm/versions/node/v24.20.0/bin/node /Users/jacky/.local/share/paws-cli/current/dist/index.mjs daemon start-sync',
            ' 6018  5707 310000 00:10:00 /Users/jacky/.nvm/versions/node/v24.20.0/bin/node --max-old-space-size=4096 /Volumes/ZHITAI TiPlus7100s/Development/jacky-github/happy/packages/happy-cli/dist/index.mjs antigravity --started-by daemon --secret-flag=SHOULD_NOT_APPEAR',
            ' 6025  6018 500000 00:09:58 /opt/homebrew/bin/agy --token=TOP_SECRET',
            ' 9999     1 250000 2-04:00:00 /Users/jacky/.nvm/versions/node/v24.20.0/bin/node /Users/jacky/Deployments/old/dist/codexWorkerEntry.mjs --started-by daemon',
            '10000  9999 600000 2-04:00:00 /opt/homebrew/bin/codex app-server',
        ].join('\n');

        const rows = parsePsOutput(psSample);
        const summary = summarizeProcessRows(rows, new Set([6018]), 5707);

        expect(summary.workerProcessCount).toBe(2);
        expect(summary.providerProcessCount).toBe(2);
        expect(summary.untrackedWorkerCount).toBe(1); // PID 9999 is untracked
        expect(summary.topProcesses[0].pid).toBe(10000);
        // Tracked worker + its provider child are tracked
        expect(summary.topProcesses.find((p) => p.pid === 6018)?.tracked).toBe(true);
        expect(summary.topProcesses.find((p) => p.pid === 6025)?.tracked).toBe(true);
        // Orphan worker AND its provider child are BOTH untracked
        expect(summary.topProcesses.find((p) => p.pid === 9999)?.tracked).toBe(false);
        expect(summary.topProcesses.find((p) => p.pid === 10000)?.tracked).toBe(false);

        const serialized = JSON.stringify(summary);
        expect(serialized).not.toContain('SHOULD_NOT_APPEAR');
        expect(serialized).not.toContain('TOP_SECRET');
    });

    it('avoids ReDoS on multi-flag node commands and ignores non-node binaries mentioning /dist/*.mjs', () => {
        const manyFlags = Array.from({ length: 35 }, (_, i) => `--opt-${i}`).join(' ');
        const rows = [
            { pid: 1001, ppid: 1, rssBytes: 100_000_000, elapsedSec: 120, command: `/usr/bin/node ${manyFlags} /app/server.js` },
            { pid: 1002, ppid: 1, rssBytes: 100_000_000, elapsedSec: 120, command: `/usr/bin/node ${manyFlags} /app/dist/server.mjs` },
            { pid: 1003, ppid: 1, rssBytes: 100_000_000, elapsedSec: 120, command: 'vim /foo/node /bar/dist/index.mjs codex' },
            { pid: 1004, ppid: 1, rssBytes: 100_000_000, elapsedSec: 120, command: `/usr/bin/node ${manyFlags} /app/dist/index.mjs codex --started-by daemon` },
        ];
        const t0 = performance.now();
        const summary = summarizeProcessRows(rows, new Set([1004]), 999);
        const elapsedMs = performance.now() - t0;

        expect(elapsedMs).toBeLessThan(100);
        expect(summary.workerProcessCount).toBe(1);
        expect(summary.topProcesses.map((p) => p.pid)).toEqual([1004]);
    });

    it('scans processes only once per inspect() call and honors includeProcesses: false', async () => {
        const reader = vi.fn(async () => []);
        const collector = createMachineHealthCollector({
            getTrackedSessionPids: () => [process.pid],
            processRowReader: reader,
        });
        try {
            const inspected = await collector.inspect();
            expect(inspected.ok).toBe(true);
            expect(reader).toHaveBeenCalledTimes(1);

            const noProc = await collector.inspect({ includeProcesses: false });
            expect(noProc.ok).toBe(true);
            expect(noProc.topProcesses).toEqual([]);
            expect(noProc.processBreakdown).toEqual([]);
            expect(reader).toHaveBeenCalledTimes(1);
        } finally {
            collector.dispose();
        }
    });

    it('merges acp antigravity workers under antigravity and excludes codex-code-mode-host helpers', () => {
        const psSample = [
            ' 80004 49745 200000 00:05:00 /Users/jacky/.nvm/versions/node/v24.20.0/bin/node --no-warnings /Users/jacky/Deployments/paws-cli/dist/index.mjs acp antigravity --happy-starting-mode remote --started-by daemon',
            ' 80011 80004 300000 00:04:59 /Users/jacky/.local/share/paws-antigravity-egress/official/agy acp',
            '  4011     1 150000 04:30:00 /Users/jacky/.nvm/versions/node/v24.20.0/bin/node /Users/jacky/Deployments/paws-cli/dist/codexWorkerEntry.mjs codex --started-by daemon',
            '  4021  4011 400000 04:29:59 /Users/jacky/.local/bin/codex app-server --listen stdio://',
            '  4475  4021  28000 04:29:30 /Users/jacky/.local/share/codex/releases/0.177.3/lib/node_modules/@openai/codex/node_modules/@openai/codex-darwin-arm64/vendor/aarch64-apple-darwin/bin/codex-code-mode-host --listen grpc+stdio://',
        ].join('\n');

        const summary = summarizeProcessRows(parsePsOutput(psSample), new Set([80004]), 49745);

        expect(summary.workerProcessCount).toBe(2);
        expect(summary.providerProcessCount).toBe(2); // agy + codex app-server (NOT codex-code-mode-host)
        expect(summary.untrackedWorkerCount).toBe(1);
        expect(summary.processBreakdown.map((b) => [b.agent, b.count])).toEqual([
            ['codex', 2],
            ['antigravity', 2],
        ]);
        expect(summary.topProcesses.find((p) => p.pid === 80004)?.role).toBe('antigravity-worker');
        expect(summary.topProcesses.find((p) => p.pid === 4475)).toBeUndefined();
    });

    it('subtracts event loop monitor resolution baseline deterministically and clamps bounds', () => {
        expect(adjustEventLoopLagMs(22.1 * 1e6, 20)).toBe(2.1);
        expect(adjustEventLoopLagMs(18.5 * 1e6, 20)).toBe(0);
        expect(adjustEventLoopLagMs(170 * 1e6, 20)).toBe(150);
        expect(adjustEventLoopLagMs(900_000 * 1e6, 20)).toBe(600_000);
        expect(adjustEventLoopLagMs(-1)).toBeNull();
        expect(adjustEventLoopLagMs(Number.NaN)).toBeNull();
    });
});
