import { execFile } from 'node:child_process';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { configuration } from '@/configuration';
import { resolveExecutable } from '@/environment/processRunner';
import {
    clampPercent,
    type AgentUsageProviderSnapshot,
    type AgentUsageWindow,
} from './agentUsageTypes';

const execFileAsync = promisify(execFile);

const MIN_USAGE_VERSION: readonly [number, number, number] = [1, 1, 11];
const VERSION_TIMEOUT_MS = 3_000;
const USAGE_TIMEOUT_MS = 21_000;
const MAX_OUTPUT_BYTES = 512 * 1024;
const WEEKLY_MINUTES = 10_080;
const SESSION_MINUTES = 300;
const VERSION_CACHE_TTL_MS = 5 * 60_000;

export const ANTIGRAVITY_USAGE_ARGS: readonly string[] = [
    '-p',
    '/usage',
    '--output-format',
    'json',
    '--print-timeout',
    '18s',
];

let cachedVersionCheck: { binaryKey: string; version: string | null; supported: boolean; checkedAt: number } | null = null;
// Persisted per store path so daemon restarts remember binaries that executed a model turn on `/usage`.
const unsafeTurnBinariesByStore = new Map<string, Set<string>>();
const storeLoadPromises = new Map<string, Promise<Set<string>>>();
const inFlightByBinary = new Map<string, Promise<AgentUsageProviderSnapshot>>();

export function resetAntigravityUsageCachesForTest(): void {
    cachedVersionCheck = null;
    unsafeTurnBinariesByStore.clear();
    storeLoadPromises.clear();
    inFlightByBinary.clear();
}

function getDefaultUnsafeStorePath(): string {
    return join(configuration.happyHomeDir, 'antigravity-unsafe-binaries.json');
}

async function loadUnsafeTurnBinaries(storePath: string): Promise<Set<string>> {
    const existingPromise = storeLoadPromises.get(storePath);
    if (existingPromise) {
        return existingPromise;
    }
    const promise = (async () => {
        let set = unsafeTurnBinariesByStore.get(storePath);
        if (!set) {
            set = new Set<string>();
            unsafeTurnBinariesByStore.set(storePath, set);
        }
        try {
            const raw = await readFile(storePath, 'utf8');
            const parsed = JSON.parse(raw) as unknown;
            if (Array.isArray(parsed)) {
                for (const item of parsed) {
                    if (typeof item === 'string' && item.trim()) {
                        set.add(item.trim());
                    }
                }
            }
        } catch {
            // Missing or unreadable store is harmless; start with empty hold set.
        }
        return set;
    })();
    storeLoadPromises.set(storePath, promise);
    return promise;
}

async function recordUnsafeTurnBinary(storePath: string, keys: readonly string[]): Promise<void> {
    const set = await loadUnsafeTurnBinaries(storePath);
    for (const key of keys) {
        if (key) set.add(key);
    }
    try {
        await mkdir(dirname(storePath), { recursive: true });
        await writeFile(storePath, JSON.stringify([...set]), 'utf8');
    } catch {
        // Best-effort persistence (read-only sandboxes still hold in memory).
    }
}

// Strict SemVer 2.0.0: rejects leading zeros in numeric version/prerelease identifiers (e.g. 1.01.11, 1.2.0-001).
const STRICT_SEMVER_LINE_RE = /^(?:agy(?:\s+cli)?\s+)?v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*))?(?:\+([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\s+\([^)]*\))?$/i;

function parseSemverDetail(raw: string): { tuple: [number, number, number]; prerelease: string | null } | null {
    for (const line of raw.split('\n')) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        const match = STRICT_SEMVER_LINE_RE.exec(trimmed);
        if (match) {
            return {
                tuple: [Number(match[1]), Number(match[2]), Number(match[3])],
                prerelease: match[4] ?? null,
            };
        }
    }
    return null;
}

export function parseSemverTuple(raw: string): [number, number, number] | null {
    return parseSemverDetail(raw)?.tuple ?? null;
}

export function isAntigravityUsageSupportedVersion(raw: string): boolean {
    const parsed = parseSemverDetail(raw);
    if (!parsed) return false;
    const { tuple, prerelease } = parsed;
    for (let i = 0; i < 3; i++) {
        if (tuple[i] > MIN_USAGE_VERSION[i]) return true;
        if (tuple[i] < MIN_USAGE_VERSION[i]) return false;
    }
    // SemVer precedence: 1.1.11-rc.1 < 1.1.11, so prereleases of the minimum version do not pass.
    return prerelease === null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readString(value: unknown): string | null {
    return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

function normalizeGroupLabel(groupName: string): string {
    const lower = groupName.toLowerCase();
    if (lower === 'gemini models' || lower === 'gemini') return 'Gemini';
    if (lower === 'claude and gpt models' || lower === 'claude/gpt') return 'Claude/GPT';
    return groupName.replace(/\s+models$/i, '').trim() || groupName;
}

function mapWindowMinutes(windowName: string | null): number {
    if (!windowName) return 0;
    const lower = windowName.toLowerCase();
    if (lower === 'weekly' || lower === '7d') return WEEKLY_MINUTES;
    if (lower === '5h' || lower === 'five_hour') return SESSION_MINUTES;
    return 0;
}

function parseResetTimestamp(raw: unknown): number | null {
    const text = readString(raw);
    if (!text) return null;
    const parsed = Date.parse(text);
    // agy emits 1970-01-01T00:00:00Z when a quota window has no active reset timer.
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

/**
 * Strictly verify that `/usage` did not execute as a billed prompt.
 * Missing `num_turns`, non-zero `num_turns`, `denied_actions`, or a non-empty `conversation_id`
 * are all treated as unsafe model execution.
 */
export function didAntigravityRunModelTurn(envelope: unknown): boolean {
    if (!isRecord(envelope)) return false;
    if (typeof envelope.num_turns === 'number' && envelope.num_turns > 0) return true;
    if (Array.isArray(envelope.denied_actions) && envelope.denied_actions.length > 0) return true;
    if (readString(envelope.conversation_id) !== null) return true;
    // For SUCCESS envelopes, require explicit numeric `num_turns === 0`.
    if (readString(envelope.status) === 'SUCCESS' && envelope.num_turns !== 0) return true;
    return false;
}

export function parseAntigravityUsageEnvelope(envelope: unknown, observedAt?: number): AgentUsageWindow[] | null {
    if (!isRecord(envelope)) return null;
    if (readString(envelope.status) !== 'SUCCESS') return null;
    if (didAntigravityRunModelTurn(envelope)) return null;
    const command = envelope.command;
    if (!isRecord(command) || readString(command.name) !== 'usage') return null;
    const data = command.data;
    if (!isRecord(data) || !Array.isArray(data.groups)) return null;

    const windows: AgentUsageWindow[] = [];
    for (const group of data.groups) {
        if (!isRecord(group)) continue;
        const rawGroupName = readString(group.name);
        if (!rawGroupName) continue;
        const groupLabel = normalizeGroupLabel(rawGroupName);
        const buckets = Array.isArray(group.buckets) ? group.buckets : [];
        for (const bucket of buckets) {
            if (!isRecord(bucket)) continue;
            if (bucket.disabled === true) continue;
            const id = readString(bucket.id);
            const remainingFraction = bucket.remaining_fraction;
            if (!id || typeof remainingFraction !== 'number' || !Number.isFinite(remainingFraction)) {
                continue;
            }
            const windowMinutes = mapWindowMinutes(readString(bucket.window));
            windows.push({
                id,
                group: groupLabel,
                label: groupLabel,
                windowMinutes,
                usedPercent: clampPercent((1 - remainingFraction) * 100),
                resetsAt: parseResetTimestamp(bucket.reset_time),
                ...(observedAt !== undefined ? { observedAt } : {}),
            });
        }
    }
    return windows;
}

function findJsonEnvelope<T>(stdout: string, reader: (parsed: unknown) => T | null): T | null {
    for (const line of stdout.split('\n')) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('{')) continue;
        try {
            const parsed = JSON.parse(trimmed);
            const result = reader(parsed);
            if (result !== null) return result;
        } catch {
            continue;
        }
    }
    return null;
}

export function parseAntigravityUsageStdout(stdout: string, observedAt?: number): {
    windows: AgentUsageWindow[] | null;
    errorText: string | null;
    ranModelTurn: boolean;
} {
    const ranModelTurn = findJsonEnvelope(stdout, (parsed) => (didAntigravityRunModelTurn(parsed) ? true : null)) === true;
    const windows = ranModelTurn ? null : findJsonEnvelope(stdout, (parsed) => parseAntigravityUsageEnvelope(parsed, observedAt));
    const errorText = findJsonEnvelope(stdout, (parsed) => (
        isRecord(parsed) && readString(parsed.status) === 'ERROR' ? readString(parsed.error) : null
    ));
    return { windows, errorText, ranModelTurn };
}

function isProxyOrNetworkErrorText(text: string): boolean {
    const lower = text.toLowerCase();
    return lower.includes('proxy')
        || lower.includes('econnrefused')
        || lower.includes('econnreset')
        || lower.includes('enotfound')
        || lower.includes('etimedout')
        || lower.includes('tls')
        || lower.includes('certificate')
        || lower.includes('socket hang up')
        || lower.includes('network');
}

function isAuthErrorText(text: string): boolean {
    const lower = text.toLowerCase();
    return lower.includes('sign in')
        || lower.includes('login')
        || lower.includes('not logged')
        || lower.includes('unauthenticated')
        || lower.includes('unauthorized')
        || lower.includes('credential');
}

export interface CollectAntigravityUsageOptions {
    command?: string;
    binaryKey?: string;
    unsafeStorePath?: string;
    env?: NodeJS.ProcessEnv;
    now?: number;
    execCommand?: (command: string, args: readonly string[], options: { timeoutMs: number; env: NodeJS.ProcessEnv }) => Promise<{ stdout: string; stderr: string }>;
}

async function defaultExecCommand(
    command: string,
    args: readonly string[],
    options: { timeoutMs: number; env: NodeJS.ProcessEnv },
): Promise<{ stdout: string; stderr: string }> {
    // Use SIGKILL on timeout so a stuck `agy` child that ignores SIGTERM cannot keep
    // `inFlightByBinary` wedged indefinitely.
    const result = await execFileAsync(command, [...args], {
        timeout: options.timeoutMs,
        killSignal: 'SIGKILL',
        maxBuffer: MAX_OUTPUT_BYTES,
        env: options.env,
        windowsHide: true,
    });
    return {
        stdout: typeof result.stdout === 'string' ? result.stdout : String(result.stdout ?? ''),
        stderr: typeof result.stderr === 'string' ? result.stderr : String(result.stderr ?? ''),
    };
}

async function computeBinaryKey(command: string, explicitKey?: string): Promise<string> {
    if (explicitKey) return explicitKey;
    try {
        const info = await stat(command);
        return `${command}:${Math.trunc(info.mtimeMs)}:${info.size}`;
    } catch {
        return command;
    }
}

export async function collectAntigravityUsage(
    options: CollectAntigravityUsageOptions = {},
): Promise<AgentUsageProviderSnapshot> {
    const now = options.now ?? Date.now();
    const env: NodeJS.ProcessEnv = {
        ...(options.env ?? process.env),
        AGY_CLI_DISABLE_AUTO_UPDATE: 'true',
    };
    const execCommand = options.execCommand ?? defaultExecCommand;
    const envPath = env.PATH ?? env.Path;
    const command = options.command ?? (
        await resolveExecutable('agy', envPath, [join(homedir(), '.local/bin/agy')], {
            pathExt: env.PATHEXT ?? env.PathExt,
        })
    );

    if (!command) {
        return {
            provider: 'antigravity',
            status: 'unavailable',
            source: 'cli',
            updatedAt: now,
            windows: [],
            errorCode: 'not-installed',
        };
    }

    const binaryKey = await computeBinaryKey(command, options.binaryKey);
    const storePath = options.unsafeStorePath ?? getDefaultUnsafeStorePath();
    const dedupKey = `${storePath}::${binaryKey}`;
    const existingInFlight = inFlightByBinary.get(dedupKey);
    if (existingInFlight) {
        return existingInFlight;
    }

    const runProbe = async (): Promise<AgentUsageProviderSnapshot> => {
        const unsafeSet = await loadUnsafeTurnBinaries(storePath);
        if (unsafeSet.has(binaryKey)) {
            return {
                provider: 'antigravity',
                status: 'unavailable',
                source: 'cli',
                updatedAt: now,
                checkedAt: now,
                windows: [],
                errorCode: 'unsupported-version',
            };
        }

        // Verify agy >= 1.1.11 so `/usage` never executes as a billed prompt.
        let versionSupported = false;
        let versionTag: string | null = null;
        if (
            cachedVersionCheck
            && cachedVersionCheck.binaryKey === binaryKey
            && now - cachedVersionCheck.checkedAt < VERSION_CACHE_TTL_MS
        ) {
            versionSupported = cachedVersionCheck.supported;
            versionTag = cachedVersionCheck.version;
        } else {
            try {
                const versionResult = await execCommand(command, ['--version'], {
                    timeoutMs: VERSION_TIMEOUT_MS,
                    env,
                });
                const combined = `${versionResult.stdout}\n${versionResult.stderr}`;
                const tuple = parseSemverTuple(combined);
                versionTag = tuple ? tuple.join('.') : null;
                versionSupported = isAntigravityUsageSupportedVersion(combined);
                cachedVersionCheck = { binaryKey, version: versionTag, supported: versionSupported, checkedAt: now };
            } catch {
                return {
                    provider: 'antigravity',
                    status: 'error',
                    source: 'cli',
                    updatedAt: now,
                    checkedAt: now,
                    windows: [],
                    errorCode: 'probe-failed',
                };
            }
        }

        const holdKey = versionTag ? `${binaryKey}@${versionTag}` : binaryKey;
        if (!versionSupported || unsafeSet.has(holdKey)) {
            return {
                provider: 'antigravity',
                status: 'unavailable',
                source: 'cli',
                updatedAt: now,
                checkedAt: now,
                windows: [],
                errorCode: 'unsupported-version',
            };
        }

        try {
            const result = await execCommand(command, ANTIGRAVITY_USAGE_ARGS, {
                timeoutMs: USAGE_TIMEOUT_MS,
                env,
            });
            const observedAt = options.now ?? Date.now();
            const parsed = parseAntigravityUsageStdout(result.stdout, observedAt);
            if (parsed.ranModelTurn) {
                // Persist block on disk + memory so daemon restarts never re-run a billed turn.
                await recordUnsafeTurnBinary(storePath, [binaryKey, holdKey]);
                return {
                    provider: 'antigravity',
                    status: 'unavailable',
                    source: 'cli',
                    updatedAt: observedAt,
                    checkedAt: observedAt,
                    windows: [],
                    errorCode: 'unsupported-version',
                };
            }
            if (parsed.windows) {
                if (parsed.windows.length === 0) {
                    return {
                        provider: 'antigravity',
                        status: 'unavailable',
                        source: 'cli',
                        updatedAt: observedAt,
                        checkedAt: observedAt,
                        windows: [],
                        errorCode: 'empty-quota',
                    };
                }
                return {
                    provider: 'antigravity',
                    status: 'ok',
                    source: 'cli',
                    updatedAt: observedAt,
                    checkedAt: observedAt,
                    windows: parsed.windows,
                    errorCode: null,
                    errorMessage: null,
                };
            }
            const combinedError = parsed.errorText || result.stderr.trim();
            if (combinedError && isProxyOrNetworkErrorText(combinedError)) {
                return {
                    provider: 'antigravity',
                    status: 'error',
                    source: 'cli',
                    updatedAt: observedAt,
                    checkedAt: observedAt,
                    windows: [],
                    errorCode: combinedError.toLowerCase().includes('proxy') ? 'proxy-error' : 'network',
                };
            }
            if (combinedError && isAuthErrorText(combinedError)) {
                return {
                    provider: 'antigravity',
                    status: 'unauthenticated',
                    source: 'cli',
                    updatedAt: observedAt,
                    checkedAt: observedAt,
                    windows: [],
                    errorCode: 'not-signed-in',
                };
            }
            return {
                provider: 'antigravity',
                status: 'error',
                source: 'cli',
                updatedAt: observedAt,
                checkedAt: observedAt,
                windows: [],
                errorCode: 'probe-failed',
            };
        } catch (error) {
            const err = error as { killed?: boolean; code?: string | number; stdout?: string; stderr?: string; message?: string };
            const stdout = typeof err?.stdout === 'string' ? err.stdout : '';
            const stderr = typeof err?.stderr === 'string' ? err.stderr : '';
            const observedAt = options.now ?? Date.now();
            if (stdout) {
                const parsed = parseAntigravityUsageStdout(stdout, observedAt);
                if (parsed.ranModelTurn) {
                    await recordUnsafeTurnBinary(storePath, [binaryKey, holdKey]);
                    return {
                        provider: 'antigravity',
                        status: 'unavailable',
                        source: 'cli',
                        updatedAt: observedAt,
                        checkedAt: observedAt,
                        windows: [],
                        errorCode: 'unsupported-version',
                    };
                }
                if (parsed.windows && parsed.windows.length > 0) {
                    return {
                        provider: 'antigravity',
                        status: 'ok',
                        source: 'cli',
                        updatedAt: observedAt,
                        checkedAt: observedAt,
                        windows: parsed.windows,
                        errorCode: null,
                        errorMessage: null,
                    };
                }
                if (parsed.errorText && isProxyOrNetworkErrorText(parsed.errorText)) {
                    return {
                        provider: 'antigravity',
                        status: 'error',
                        source: 'cli',
                        updatedAt: observedAt,
                        checkedAt: observedAt,
                        windows: [],
                        errorCode: parsed.errorText.toLowerCase().includes('proxy') ? 'proxy-error' : 'network',
                    };
                }
                if (parsed.errorText && isAuthErrorText(parsed.errorText)) {
                    return {
                        provider: 'antigravity',
                        status: 'unauthenticated',
                        source: 'cli',
                        updatedAt: observedAt,
                        checkedAt: observedAt,
                        windows: [],
                        errorCode: 'not-signed-in',
                    };
                }
            }
            const errText = `${stderr} ${err?.message ?? ''}`.trim();
            if (errText && isProxyOrNetworkErrorText(errText)) {
                return {
                    provider: 'antigravity',
                    status: 'error',
                    source: 'cli',
                    updatedAt: observedAt,
                    checkedAt: observedAt,
                    windows: [],
                    errorCode: errText.toLowerCase().includes('proxy') ? 'proxy-error' : 'network',
                };
            }
            if (errText && isAuthErrorText(errText)) {
                return {
                    provider: 'antigravity',
                    status: 'unauthenticated',
                    source: 'cli',
                    updatedAt: observedAt,
                    checkedAt: observedAt,
                    windows: [],
                    errorCode: 'not-signed-in',
                };
            }
            if (err?.killed || err?.code === 'ETIMEDOUT') {
                return {
                    provider: 'antigravity',
                    status: 'error',
                    source: 'cli',
                    updatedAt: observedAt,
                    checkedAt: observedAt,
                    windows: [],
                    errorCode: 'timeout',
                };
            }
            return {
                provider: 'antigravity',
                status: 'error',
                source: 'cli',
                updatedAt: observedAt,
                checkedAt: observedAt,
                windows: [],
                errorCode: 'probe-failed',
            };
        }
    };

    const task = runProbe().finally(() => {
        inFlightByBinary.delete(dedupKey);
    });
    inFlightByBinary.set(dedupKey, task);
    return task;
}
