import { execFile } from 'node:child_process';
import { readdir, readFile, statfs } from 'node:fs/promises';
import { cpus, freemem, homedir, loadavg, totalmem } from 'node:os';
import { monitorEventLoopDelay, type IntervalHistogram } from 'node:perf_hooks';
import { promisify } from 'node:util';
import type {
    MachineHealthInspectResponse,
    MachineHealthSnapshot,
    MachineProcessBreakdownItem,
    MachineTopProcess,
} from '@slopus/happy-wire';

const execFileAsync = promisify(execFile);

const EXEC_TIMEOUT_MS = 3_000;
const FAST_CACHE_TTL_MS = 15_000;
const PROCESS_CACHE_TTL_MS = 60_000;
const TOP_PROCESSES_LIMIT = 8;
const EVENT_LOOP_RESOLUTION_MS = 20;
const MAX_EVENT_LOOP_LAG_MS = 600_000;

export function adjustEventLoopLagMs(p95Ns: number, resolutionMs: number = EVENT_LOOP_RESOLUTION_MS): number | null {
    if (!Number.isFinite(p95Ns) || p95Ns < 0) return null;
    const adjustedMs = Math.max(0, (p95Ns / 1e6) - resolutionMs);
    return Math.min(MAX_EVENT_LOOP_LAG_MS, Math.round(adjustedMs * 10) / 10);
}

function cLocaleEnv(): NodeJS.ProcessEnv {
    return { ...process.env, LC_ALL: 'C', LANG: 'C' };
}

function parseSizeToken(valueText: string, unitText?: string): number | null {
    const normalized = valueText.replace(',', '.');
    const value = Number.parseFloat(normalized);
    if (!Number.isFinite(value) || value < 0) return null;
    const unit = (unitText ?? 'B').toUpperCase();
    const mult = unit === 'T' || unit === 'TB' ? 1024 ** 4
        : unit === 'G' || unit === 'GB' ? 1024 ** 3
        : unit === 'M' || unit === 'MB' ? 1024 ** 2
        : unit === 'K' || unit === 'KB' ? 1024
        : 1;
    return Math.round(value * mult);
}

/**
 * Parses macOS `sysctl -n vm.swapusage` output, e.g.:
 * `total = 25600.00M  used = 23310.25M  free = 2289.75M  (encrypted)`
 * Handles both dot and comma decimal separators defensively.
 */
export function parseDarwinSwapUsage(output: string): { totalBytes: number; usedBytes: number } | null {
    const totalMatch = output.match(/total\s*=\s*([0-9]+[.,]?[0-9]*)\s*([KMGT]?B?)/i);
    const usedMatch = output.match(/used\s*=\s*([0-9]+[.,]?[0-9]*)\s*([KMGT]?B?)/i);
    if (!totalMatch || !usedMatch) return null;
    const totalBytes = parseSizeToken(totalMatch[1], totalMatch[2]);
    const usedBytes = parseSizeToken(usedMatch[1], usedMatch[2]);
    if (totalBytes === null || usedBytes === null) return null;
    return { totalBytes, usedBytes };
}

/**
 * Parses macOS `vm_stat` output to estimate realistic available memory matching Activity Monitor:
 * `used = (Anonymous - Purgeable) + Wired + OccupiedByCompressor` when those counters exist,
 * avoiding double-counting purgeable pages or treating swap-thrashing anonymous inactive pages as free.
 * Falls back to `(free + inactive + speculative) * pageSize` when modern counters are absent.
 */
export function parseDarwinVmStatAvailableBytes(output: string, memTotalBytes?: number): number | null {
    const pageSizeMatch = output.match(/page size of (\d+) bytes/i);
    const pageSize = pageSizeMatch ? Number.parseInt(pageSizeMatch[1], 10) : 4096;
    if (!Number.isFinite(pageSize) || pageSize <= 0) return null;

    const readPages = (label: string): number | null => {
        const re = new RegExp(`${label}:\\s+(\\d+)\\.`, 'i');
        const match = output.match(re);
        if (!match) return null;
        const parsed = Number.parseInt(match[1], 10);
        return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
    };

    const anonymous = readPages('Anonymous pages');
    const wired = readPages('Pages wired down');
    const compressed = readPages('Pages occupied by compressor');
    const purgeable = readPages('Pages purgeable') ?? 0;

    if (
        typeof memTotalBytes === 'number'
        && Number.isFinite(memTotalBytes)
        && memTotalBytes > 0
        && anonymous !== null
        && wired !== null
        && compressed !== null
    ) {
        const appPages = Math.max(0, anonymous - purgeable);
        const usedBytes = (appPages + wired + compressed) * pageSize;
        return Math.max(0, Math.min(memTotalBytes, memTotalBytes - usedBytes));
    }

    const free = readPages('Pages free') ?? 0;
    const inactive = readPages('Pages inactive') ?? 0;
    const speculative = readPages('Pages speculative') ?? 0;
    const totalPages = free + inactive + speculative;
    if (totalPages <= 0) return null;
    const avail = totalPages * pageSize;
    return typeof memTotalBytes === 'number' && memTotalBytes > 0 ? Math.min(memTotalBytes, avail) : avail;
}

/**
 * Parses Linux `/proc/meminfo` (zero subprocess spawn).
 */
export function parseLinuxMemInfo(content: string): {
    memTotalBytes: number | null;
    memAvailableBytes: number | null;
    swapTotalBytes: number | null;
    swapUsedBytes: number | null;
} {
    const readKb = (key: string): number | null => {
        const re = new RegExp(`^${key}:\\s+(\\d+)\\s+kB`, 'm');
        const match = content.match(re);
        return match ? Number.parseInt(match[1], 10) * 1024 : null;
    };
    const memTotalBytes = readKb('MemTotal');
    const memAvailableBytes = readKb('MemAvailable') ?? readKb('MemFree');
    const swapTotalBytes = readKb('SwapTotal');
    const swapFreeBytes = readKb('SwapFree');
    const swapUsedBytes = swapTotalBytes !== null && swapFreeBytes !== null
        ? Math.max(0, swapTotalBytes - swapFreeBytes)
        : null;
    return { memTotalBytes, memAvailableBytes, swapTotalBytes, swapUsedBytes };
}

/**
 * Parses POSIX `ps` `etime` formats (`mm:ss`, `hh:mm:ss`, `dd-hh:mm:ss`).
 */
export function parseElapsedTimeSec(etime: string): number | null {
    const trimmed = etime.trim();
    if (!trimmed) return null;
    let days = 0;
    let rest = trimmed;
    const dashIdx = trimmed.indexOf('-');
    if (dashIdx >= 0) {
        days = Number.parseInt(trimmed.slice(0, dashIdx), 10);
        rest = trimmed.slice(dashIdx + 1);
        if (!Number.isFinite(days) || days < 0) return null;
    }
    const parts = rest.split(':').map((p) => Number.parseInt(p, 10));
    if (parts.some((n) => !Number.isFinite(n) || n < 0)) return null;
    if (parts.length === 2) {
        return days * 86_400 + parts[0] * 60 + parts[1];
    }
    if (parts.length === 3) {
        return days * 86_400 + parts[0] * 3600 + parts[1] * 60 + parts[2];
    }
    return null;
}

export interface ProcessSummary {
    workerProcessCount: number;
    providerProcessCount: number;
    untrackedWorkerCount: number;
    processBreakdown: MachineProcessBreakdownItem[];
    topProcesses: MachineTopProcess[];
}

interface RawProcessRow {
    pid: number;
    ppid: number;
    rssBytes: number;
    elapsedSec: number | null;
    command: string;
}

// Strictly linear O(N) worker entry matcher (no nested quantifiers; supports spaces in installation paths).
const PAWS_WORKER_DIST_RE = /\/dist\/(index|codexWorkerEntry|claudeWorkerEntry|acpWorkerEntry)\.mjs(?:\s+([\s\S]*))?$/;
const WORKER_SUBCOMMANDS = new Set(['codex', 'claude', 'acp', 'opencode', 'antigravity', 'gemini', 'personal', 'ask', 'openclaw']);

function classifyProcess(row: RawProcessRow, selfPid: number): { kind: 'worker' | 'provider'; agent: string; role: string } | null {
    if (row.pid === selfPid) return null;
    const cmd = row.command;
    if (!cmd) return null;

    const firstToken = cmd.split(/\s+/, 1)[0] ?? '';
    const baseName = firstToken.split('/').pop() ?? '';

    if (
        (baseName === 'node' || baseName === 'node.exe')
        && cmd.includes('/dist/')
        && cmd.includes('.mjs')
    ) {
        const workerMatch = PAWS_WORKER_DIST_RE.exec(cmd);
        if (workerMatch) {
            const entry = workerMatch[1];
            const rest = (workerMatch[2] ?? '').trim();
            const firstArg = rest.split(/\s+/, 1)[0] ?? '';
            if (entry === 'index') {
                if (firstArg === 'daemon') return null; // daemon itself is reported separately
                if (!WORKER_SUBCOMMANDS.has(firstArg) && !rest.includes('--started-by')) return null;
                let agent = WORKER_SUBCOMMANDS.has(firstArg) ? firstArg : 'paws-worker';
                if (agent === 'acp') {
                    const secondArg = rest.split(/\s+/, 2)[1] ?? '';
                    if (secondArg && !secondArg.startsWith('-') && WORKER_SUBCOMMANDS.has(secondArg)) {
                        agent = secondArg;
                    }
                }
                return { kind: 'worker', agent, role: `${agent}-worker` };
            }
            const agent = entry === 'codexWorkerEntry' ? 'codex'
                : entry === 'claudeWorkerEntry' ? 'claude'
                : 'acp';
            return { kind: 'worker', agent, role: `${agent}-worker` };
        }
    }

    if (
        baseName === 'codex'
        || baseName === 'codex.exe'
        || ((baseName === 'node' || baseName === 'node.exe') && cmd.includes('/@openai/codex/'))
    ) {
        return { kind: 'provider', agent: 'codex', role: 'codex-provider' };
    }
    if (baseName === 'claude' || baseName === 'claude.exe' || cmd.includes('/@anthropic-ai/claude-code/')) {
        return { kind: 'provider', agent: 'claude', role: 'claude-provider' };
    }
    if (baseName === 'agy' || cmd.includes('/antigravity-cli/')) {
        return { kind: 'provider', agent: 'antigravity', role: 'antigravity-provider' };
    }
    if (baseName === 'opencode') {
        return { kind: 'provider', agent: 'opencode', role: 'opencode-provider' };
    }
    if (baseName === 'gemini') {
        return { kind: 'provider', agent: 'gemini', role: 'gemini-provider' };
    }
    return null;
}

export function summarizeProcessRows(
    rows: readonly RawProcessRow[],
    trackedPids: ReadonlySet<number>,
    selfPid: number,
): ProcessSummary {
    let workerProcessCount = 0;
    let providerProcessCount = 0;
    let untrackedWorkerCount = 0;
    const byAgent = new Map<string, { count: number; totalRssBytes: number }>();
    const interesting: MachineTopProcess[] = [];

    const trackedWorkerPids = new Set<number>();
    const classified: Array<{ row: RawProcessRow; info: NonNullable<ReturnType<typeof classifyProcess>> }> = [];

    for (const row of rows) {
        const info = classifyProcess(row, selfPid);
        if (!info) continue;
        classified.push({ row, info });
        if (info.kind === 'worker' && trackedPids.has(row.pid)) {
            trackedWorkerPids.add(row.pid);
        }
    }

    for (const { row, info } of classified) {
        // Only providers whose parent is an actively tracked worker (or directly tracked) are marked tracked.
        const isTracked = info.kind === 'worker'
            ? trackedPids.has(row.pid)
            : trackedPids.has(row.pid) || trackedPids.has(row.ppid) || trackedWorkerPids.has(row.ppid);

        if (info.kind === 'worker') {
            workerProcessCount += 1;
            if (!isTracked) {
                untrackedWorkerCount += 1;
            }
        } else {
            providerProcessCount += 1;
        }

        const bucket = byAgent.get(info.agent) ?? { count: 0, totalRssBytes: 0 };
        bucket.count += 1;
        bucket.totalRssBytes += row.rssBytes;
        byAgent.set(info.agent, bucket);

        interesting.push({
            pid: row.pid,
            role: info.role,
            rssBytes: row.rssBytes,
            elapsedSec: row.elapsedSec,
            tracked: isTracked,
        });
    }

    const processBreakdown: MachineProcessBreakdownItem[] = Array.from(byAgent.entries())
        .map(([agent, stat]) => ({ agent, count: stat.count, totalRssBytes: stat.totalRssBytes }))
        .sort((a, b) => b.totalRssBytes - a.totalRssBytes || b.count - a.count);

    const topProcesses = interesting
        .sort((a, b) => b.rssBytes - a.rssBytes)
        .slice(0, TOP_PROCESSES_LIMIT);

    return {
        workerProcessCount,
        providerProcessCount,
        untrackedWorkerCount,
        processBreakdown,
        topProcesses,
    };
}

export function parsePsOutput(psOutput: string): RawProcessRow[] {
    const rows: RawProcessRow[] = [];
    for (const line of psOutput.split('\n')) {
        const match = line.match(/^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(.+)$/);
        if (!match) continue;
        const pid = Number.parseInt(match[1], 10);
        const ppid = Number.parseInt(match[2], 10);
        const rssKb = Number.parseInt(match[3], 10);
        if (!Number.isFinite(pid) || !Number.isFinite(ppid) || !Number.isFinite(rssKb)) continue;
        rows.push({
            pid,
            ppid,
            rssBytes: Math.max(0, rssKb) * 1024,
            elapsedSec: parseElapsedTimeSec(match[4]),
            command: match[5].trim(),
        });
    }
    return rows;
}

async function readLinuxProcRows(): Promise<RawProcessRow[] | null> {
    let entries: string[];
    try {
        entries = await readdir('/proc');
    } catch {
        return null;
    }
    const rows: RawProcessRow[] = [];
    for (const entry of entries) {
        if (!/^\d+$/.test(entry)) continue;
        const pid = Number.parseInt(entry, 10);
        try {
            const [cmdlineBuf, statusText] = await Promise.all([
                readFile(`/proc/${entry}/cmdline`),
                readFile(`/proc/${entry}/status`, 'utf8'),
            ]);
            const command = cmdlineBuf.toString('utf8').replace(/\0+/g, ' ').trim();
            if (!command) continue;
            const ppidMatch = statusText.match(/^PPid:\s+(\d+)/m);
            const rssMatch = statusText.match(/^VmRSS:\s+(\d+)\s+kB/m);
            rows.push({
                pid,
                ppid: ppidMatch ? Number.parseInt(ppidMatch[1], 10) : 0,
                rssBytes: rssMatch ? Number.parseInt(rssMatch[1], 10) * 1024 : 0,
                elapsedSec: null,
                command,
            });
        } catch {
            // Process exited while scanning
        }
    }
    return rows;
}

async function readProcessRows(platform: NodeJS.Platform): Promise<RawProcessRow[] | null> {
    if (platform === 'win32') return null;
    // Prefer zero-fork /proc scan on Linux (immune to procps 80-col truncation and missing `ps` in slim containers).
    if (platform === 'linux') {
        const procRows = await readLinuxProcRows();
        if (procRows !== null) return procRows;
        try {
            const { stdout } = await execFileAsync(
                'ps',
                ['-eww', '-o', 'pid=,ppid=,rss=,etime=,args='],
                { timeout: EXEC_TIMEOUT_MS, maxBuffer: 4 * 1024 * 1024, env: cLocaleEnv() },
            );
            return parsePsOutput(stdout);
        } catch {
            return null;
        }
    }
    try {
        const { stdout } = await execFileAsync(
            '/bin/ps',
            ['-axww', '-o', 'pid=,ppid=,rss=,etime=,command='],
            { timeout: EXEC_TIMEOUT_MS, maxBuffer: 4 * 1024 * 1024, env: cLocaleEnv() },
        );
        return parsePsOutput(stdout);
    } catch {
        return null;
    }
}

async function readHostMemoryAndSwap(platform: NodeJS.Platform): Promise<{
    memTotalBytes: number;
    memAvailableBytes: number;
    swapTotalBytes: number | null;
    swapUsedBytes: number | null;
}> {
    const fallbackTotal = totalmem();
    const fallbackAvail = freemem();

    if (platform === 'darwin') {
        const env = cLocaleEnv();
        const [swapRes, vmRes] = await Promise.all([
            execFileAsync('/usr/sbin/sysctl', ['-n', 'vm.swapusage'], { timeout: EXEC_TIMEOUT_MS, maxBuffer: 64 * 1024, env })
                .then((r) => parseDarwinSwapUsage(r.stdout))
                .catch(() => null),
            execFileAsync('/usr/bin/vm_stat', [], { timeout: EXEC_TIMEOUT_MS, maxBuffer: 64 * 1024, env })
                .then((r) => parseDarwinVmStatAvailableBytes(r.stdout, fallbackTotal))
                .catch(() => null),
        ]);
        return {
            memTotalBytes: fallbackTotal,
            memAvailableBytes: vmRes !== null ? Math.min(fallbackTotal, vmRes) : fallbackAvail,
            swapTotalBytes: swapRes?.totalBytes ?? null,
            swapUsedBytes: swapRes?.usedBytes ?? null,
        };
    }

    if (platform === 'linux') {
        const memInfo = await readFile('/proc/meminfo', 'utf8')
            .then((text) => parseLinuxMemInfo(text))
            .catch(() => null);
        if (memInfo) {
            return {
                memTotalBytes: memInfo.memTotalBytes ?? fallbackTotal,
                memAvailableBytes: memInfo.memAvailableBytes ?? fallbackAvail,
                swapTotalBytes: memInfo.swapTotalBytes,
                swapUsedBytes: memInfo.swapUsedBytes,
            };
        }
    }

    return {
        memTotalBytes: fallbackTotal,
        memAvailableBytes: fallbackAvail,
        swapTotalBytes: null,
        swapUsedBytes: null,
    };
}

async function readDiskUsage(targetPath: string): Promise<{ diskTotalBytes: number | null; diskAvailableBytes: number | null }> {
    try {
        const stats = await statfs(targetPath);
        const blockSize = Number(stats.bsize);
        const total = Number(stats.blocks) * blockSize;
        const avail = Number(stats.bavail) * blockSize;
        if (!Number.isFinite(total) || !Number.isFinite(avail) || total <= 0) {
            return { diskTotalBytes: null, diskAvailableBytes: null };
        }
        return { diskTotalBytes: Math.round(total), diskAvailableBytes: Math.max(0, Math.round(avail)) };
    } catch {
        return { diskTotalBytes: null, diskAvailableBytes: null };
    }
}

export interface MachineHealthCollector {
    getCachedSnapshot(): MachineHealthSnapshot | null;
    refreshInBackground(): void;
    sampleSnapshot(options?: { force?: boolean; includeProcesses?: boolean }): Promise<MachineHealthSnapshot>;
    inspect(options?: { includeProcesses?: boolean }): Promise<MachineHealthInspectResponse>;
    dispose(): void;
}

export interface MachineHealthCollectorOptions {
    getTrackedSessionPids?: () => number[];
    platform?: NodeJS.Platform;
    diskPath?: string;
    processRowReader?: () => Promise<RawProcessRow[] | null>;
}

export function createMachineHealthCollector(options: MachineHealthCollectorOptions = {}): MachineHealthCollector {
    const platform = options.platform ?? process.platform;
    const diskPath = options.diskPath ?? homedir();
    const readRows = options.processRowReader ?? (() => readProcessRows(platform));
    let elDelay: IntervalHistogram | null = null;
    try {
        elDelay = monitorEventLoopDelay({ resolution: EVENT_LOOP_RESOLUTION_MS });
        elDelay.enable();
    } catch {
        elDelay = null;
    }

    let cachedSnapshot: MachineHealthSnapshot | null = null;
    let lastFastSampleAt = 0;
    let cachedProcessSummary: ProcessSummary | null = null;
    let lastProcessSampleAt = 0;
    let lastEventLoopLagMs = 0;
    let inFlightRefresh: Promise<MachineHealthSnapshot> | null = null;
    let disposed = false;

    const readEventLoopLagMs = (): number => {
        if (!elDelay) return lastEventLoopLagMs;
        if (elDelay.count > 0) {
            const adjusted = adjustEventLoopLagMs(elDelay.percentile(95), EVENT_LOOP_RESOLUTION_MS);
            elDelay.reset();
            if (adjusted !== null) {
                lastEventLoopLagMs = adjusted;
            }
        }
        return lastEventLoopLagMs;
    };

    const sampleProcessSummary = async (trackedPids: ReadonlySet<number>, force: boolean): Promise<ProcessSummary | null> => {
        const now = Date.now();
        if (!force && cachedProcessSummary && now - lastProcessSampleAt < PROCESS_CACHE_TTL_MS) {
            return cachedProcessSummary;
        }
        const rows = await readRows();
        if (!rows) return cachedProcessSummary;
        const summary = summarizeProcessRows(rows, trackedPids, process.pid);
        cachedProcessSummary = summary;
        lastProcessSampleAt = Date.now();
        return summary;
    };

    const sampleInternal = async (opts?: { force?: boolean; includeProcesses?: boolean }): Promise<{
        health: MachineHealthSnapshot;
        procSummary: ProcessSummary | null;
    }> => {
        const now = Date.now();
        const force = opts?.force === true;
        const includeProcesses = opts?.includeProcesses !== false;
        if (!force && cachedSnapshot && now - lastFastSampleAt < FAST_CACHE_TTL_MS) {
            return { health: cachedSnapshot, procSummary: cachedProcessSummary };
        }

        const trackedPids = new Set(options.getTrackedSessionPids?.() ?? []);
        const [memSwap, disk, procSummary] = await Promise.all([
            readHostMemoryAndSwap(platform),
            readDiskUsage(diskPath),
            includeProcesses ? sampleProcessSummary(trackedPids, force) : Promise.resolve(cachedProcessSummary),
        ]);

        const loads = loadavg();
        const memUsage = process.memoryUsage();
        const snapshot: MachineHealthSnapshot = {
            sampledAt: Date.now(),
            platform,
            cpuCount: Math.max(1, cpus().length || 1),
            loadAvg1m: Math.round((loads[0] ?? 0) * 100) / 100,
            loadAvg5m: Math.round((loads[1] ?? 0) * 100) / 100,
            memTotalBytes: memSwap.memTotalBytes,
            memAvailableBytes: memSwap.memAvailableBytes,
            swapTotalBytes: memSwap.swapTotalBytes,
            swapUsedBytes: memSwap.swapUsedBytes,
            diskTotalBytes: disk.diskTotalBytes,
            diskAvailableBytes: disk.diskAvailableBytes,
            daemonRssBytes: memUsage.rss,
            daemonHeapUsedBytes: memUsage.heapUsed,
            daemonUptimeSec: Math.max(0, Math.floor(process.uptime())),
            eventLoopLagMs: readEventLoopLagMs(),
            trackedSessions: trackedPids.size,
            workerProcessCount: procSummary ? procSummary.workerProcessCount : null,
            providerProcessCount: procSummary ? procSummary.providerProcessCount : null,
        };

        if (!disposed) {
            cachedSnapshot = snapshot;
            lastFastSampleAt = snapshot.sampledAt;
        }
        return { health: snapshot, procSummary };
    };

    const sampleSnapshot = async (opts?: { force?: boolean; includeProcesses?: boolean }): Promise<MachineHealthSnapshot> => {
        const { health } = await sampleInternal(opts);
        return health;
    };

    const refreshInBackground = () => {
        if (disposed || inFlightRefresh) return;
        inFlightRefresh = sampleSnapshot()
            .catch(() => cachedSnapshot as MachineHealthSnapshot)
            .finally(() => {
                inFlightRefresh = null;
            });
    };

    const inspect = async (opts?: { includeProcesses?: boolean }): Promise<MachineHealthInspectResponse> => {
        const includeProcesses = opts?.includeProcesses !== false;
        const { health, procSummary } = await sampleInternal({ force: true, includeProcesses });
        return {
            ok: true,
            health,
            processBreakdown: includeProcesses ? (procSummary?.processBreakdown ?? []) : [],
            topProcesses: includeProcesses ? (procSummary?.topProcesses ?? []) : [],
            untrackedWorkerCount: includeProcesses ? (procSummary?.untrackedWorkerCount ?? 0) : 0,
        };
    };

    return {
        getCachedSnapshot: () => cachedSnapshot,
        refreshInBackground,
        sampleSnapshot,
        inspect,
        dispose: () => {
            disposed = true;
            try {
                elDelay?.disable();
            } catch {
                // ignore
            }
        },
    };
}
