/**
 * Minimal persistence functions for happy CLI
 * 
 * Handles settings and private key storage in ~/.happy/ or local .happy/
 */

import { FileHandle } from 'node:fs/promises'
import { readFile, writeFile, mkdir, open, unlink, rename, stat } from 'node:fs/promises'
import { existsSync, writeFileSync, readFileSync, unlinkSync, renameSync, linkSync } from 'node:fs'
import { constants } from 'node:fs'
import os from 'node:os'
import { randomUUID } from 'node:crypto'
import { configuration } from '@/configuration'
import * as z from 'zod';
import { encodeBase64, decodeBase64 } from '@/api/encryption';
import type { Metadata } from '@/api/types';
import { logger } from '@/ui/logger';

export const SandboxConfigSchema = z.object({
  enabled: z.boolean().default(false),
  workspaceRoot: z.string().optional(),
  sessionIsolation: z.enum(['strict', 'workspace', 'custom']).default('workspace'),
  customWritePaths: z.array(z.string()).default([]),
  denyReadPaths: z.array(z.string()).default(['~/.ssh', '~/.aws', '~/.gnupg']),
  extraWritePaths: z.array(z.string()).default(['/tmp']),
  denyWritePaths: z.array(z.string()).default(['.env']),
  networkMode: z.enum(['blocked', 'allowed', 'custom']).default('allowed'),
  allowedDomains: z.array(z.string()).default([]),
  deniedDomains: z.array(z.string()).default([]),
  allowLocalBinding: z.boolean().default(true),
});

export type SandboxConfig = z.infer<typeof SandboxConfigSchema>;

// Settings schema version: Integer for overall Settings structure compatibility
// Incremented when Settings structure changes (e.g., adding profiles array was v1→v2)
// Used for migration logic in readSettings()
export const SUPPORTED_SCHEMA_VERSION = 2;

interface Settings {
  schemaVersion: number
  onboardingCompleted: boolean
  machineId?: string
  machineIdConfirmedByServer?: boolean
  daemonAutoStartWhenRunningHappy?: boolean
  chromeMode?: boolean
  sandboxConfig?: SandboxConfig
  serverUrl?: string
  webappUrl?: string
}

const defaultSettings: Settings = {
  schemaVersion: SUPPORTED_SCHEMA_VERSION,
  onboardingCompleted: false,
  sandboxConfig: undefined,
}

/**
 * Migrate settings from old schema versions to current
 * Always backwards compatible - preserves all data
 */
function migrateSettings(raw: any, fromVersion: number): any {
  let migrated = { ...raw };

  // Future migrations go here:
  // if (fromVersion < 3) { ... }

  return migrated;
}

/**
 * Daemon state persisted locally (different from API DaemonState)
 * This is written to disk by the daemon to track its local process state
 */
export interface DaemonLocallyPersistedState {
  pid: number;
  httpPort: number;
  controlToken?: string; // Absent in state written by older daemons
  startTime: string;
  startedWithCliVersion: string;
  lastHeartbeat?: string;
  daemonLogPath?: string;
}

export async function readSettings(): Promise<Settings> {
  if (!existsSync(configuration.settingsFile)) {
    return { ...defaultSettings }
  }

  try {
    // Read raw settings
    const content = await readFile(configuration.settingsFile, 'utf8')
    const raw = JSON.parse(content)

    // Check schema version (default to 1 if missing)
    const schemaVersion = raw.schemaVersion ?? 1;

    // Warn if schema version is newer than supported
    if (schemaVersion > SUPPORTED_SCHEMA_VERSION) {
      logger.warn(
        `⚠️ Settings schema v${schemaVersion} > supported v${SUPPORTED_SCHEMA_VERSION}. ` +
        'Update happy-cli for full functionality.'
      );
    }

    // Migrate if needed
    const migrated = migrateSettings(raw, schemaVersion);

    if (migrated.sandboxConfig !== undefined) {
      try {
        migrated.sandboxConfig = SandboxConfigSchema.parse(migrated.sandboxConfig);
      } catch (error: any) {
        logger.warn(`⚠️ Invalid sandbox config - skipping. Error: ${error.message}`);
        migrated.sandboxConfig = undefined;
      }
    }

    // Merge with defaults to ensure all required fields exist
    return { ...defaultSettings, ...migrated };
  } catch (error: any) {
    logger.warn(`Failed to read settings: ${error.message}`);
    // Return defaults on any error
    return { ...defaultSettings }
  }
}

export async function writeSettings(settings: Settings): Promise<void> {
  if (!existsSync(configuration.happyHomeDir)) {
    await mkdir(configuration.happyHomeDir, { recursive: true, mode: 0o700 })
  }

  // Ensure schema version is set before writing
  const settingsWithVersion = {
    ...settings,
    schemaVersion: settings.schemaVersion ?? SUPPORTED_SCHEMA_VERSION
  };

  await writeFile(configuration.settingsFile, JSON.stringify(settingsWithVersion, null, 2), { mode: 0o600 })
}

/**
 * Atomically update settings with multi-process safety via file locking
 * @param updater Function that takes current settings and returns updated settings
 * @returns The updated settings
 */
export async function updateSettings(
  updater: (current: Settings) => Settings | Promise<Settings>
): Promise<Settings> {
  // Timing constants
  const LOCK_RETRY_INTERVAL_MS = 100;  // How long to wait between lock attempts
  const MAX_LOCK_ATTEMPTS = 50;        // Maximum number of attempts (5 seconds total)
  const STALE_LOCK_TIMEOUT_MS = 10000; // Consider lock stale after 10 seconds

  const lockFile = configuration.settingsFile + '.lock';
  const tmpFile = configuration.settingsFile + '.tmp';
  let fileHandle;
  let attempts = 0;

  // Acquire exclusive lock with retries
  while (attempts < MAX_LOCK_ATTEMPTS) {
    try {
      // O_CREAT | O_EXCL | O_WRONLY = create exclusively, fail if exists
      fileHandle = await open(lockFile, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY, 0o600);
      break;
    } catch (err: any) {
      if (err.code === 'EEXIST') {
        // Lock file exists, wait and retry
        attempts++;
        await new Promise(resolve => setTimeout(resolve, LOCK_RETRY_INTERVAL_MS));

        // Check for stale lock
        try {
          const stats = await stat(lockFile);
          if (Date.now() - stats.mtimeMs > STALE_LOCK_TIMEOUT_MS) {
            await unlink(lockFile).catch(() => { });
          }
        } catch { }
      } else {
        throw err;
      }
    }
  }

  if (!fileHandle) {
    throw new Error(`Failed to acquire settings lock after ${MAX_LOCK_ATTEMPTS * LOCK_RETRY_INTERVAL_MS / 1000} seconds`);
  }

  try {
    // Read current settings with defaults
    const current = await readSettings() || { ...defaultSettings };

    // Apply update
    const updated = await updater(current);

    // Ensure directory exists
    if (!existsSync(configuration.happyHomeDir)) {
      await mkdir(configuration.happyHomeDir, { recursive: true, mode: 0o700 });
    }

    // Write atomically using rename
    await writeFile(tmpFile, JSON.stringify(updated, null, 2), { mode: 0o600 });
    await rename(tmpFile, configuration.settingsFile); // Atomic on POSIX

    return updated;
  } finally {
    // Release lock
    await fileHandle.close();
    await unlink(lockFile).catch(() => { }); // Remove lock file
  }
}

//
// Authentication
//

const credentialsSchema = z.object({
  token: z.string(),
  secret: z.string().base64().nullish(), // Legacy
  encryption: z.object({
    publicKey: z.string().base64(),
    machineKey: z.string().base64()
  }).nullish()
})

export type Credentials = {
  token: string,
  encryption: {
    type: 'legacy', secret: Uint8Array
  } | {
    type: 'dataKey', publicKey: Uint8Array, machineKey: Uint8Array
  }
}

export async function readCredentials(): Promise<Credentials | null> {
  if (!existsSync(configuration.privateKeyFile)) {
    return null
  }
  try {
    const keyBase64 = (await readFile(configuration.privateKeyFile, 'utf8'));
    const credentials = credentialsSchema.parse(JSON.parse(keyBase64));
    if (credentials.secret) {
      return {
        token: credentials.token,
        encryption: {
          type: 'legacy',
          secret: new Uint8Array(Buffer.from(credentials.secret, 'base64'))
        }
      };
    } else if (credentials.encryption) {
      return {
        token: credentials.token,
        encryption: {
          type: 'dataKey',
          publicKey: new Uint8Array(Buffer.from(credentials.encryption.publicKey, 'base64')),
          machineKey: new Uint8Array(Buffer.from(credentials.encryption.machineKey, 'base64'))
        }
      }
    }
  } catch {
    return null
  }
  return null
}

export async function writeCredentialsLegacy(credentials: { secret: Uint8Array, token: string }): Promise<void> {
  if (!existsSync(configuration.happyHomeDir)) {
    await mkdir(configuration.happyHomeDir, { recursive: true, mode: 0o700 })
  }
  await writeFile(configuration.privateKeyFile, JSON.stringify({
    secret: encodeBase64(credentials.secret),
    token: credentials.token
  }, null, 2), { mode: 0o600 });
}

export async function writeCredentialsDataKey(credentials: { publicKey: Uint8Array, machineKey: Uint8Array, token: string }): Promise<void> {
  if (!existsSync(configuration.happyHomeDir)) {
    await mkdir(configuration.happyHomeDir, { recursive: true, mode: 0o700 })
  }
  await writeFile(configuration.privateKeyFile, JSON.stringify({
    encryption: { publicKey: encodeBase64(credentials.publicKey), machineKey: encodeBase64(credentials.machineKey) },
    token: credentials.token
  }, null, 2), { mode: 0o600 });
}

export async function clearCredentials(): Promise<void> {
  if (existsSync(configuration.privateKeyFile)) {
    await unlink(configuration.privateKeyFile);
  }
}

export async function clearMachineId(): Promise<void> {
  await updateSettings(settings => ({
    ...settings,
    machineId: undefined
  }));
}

/**
 * Read daemon state from local file
 */
export class InvalidDaemonStateError extends Error {}

export async function readDaemonState(): Promise<DaemonLocallyPersistedState | null> {
  for (const path of [configuration.daemonStateFile, configuration.legacyDaemonStateFile]) {
    let content: string;
    try {
      content = await readFile(path, 'utf-8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
      throw new Error(`Cannot read daemon state: ${path}`);
    }
    // Only the legacy filename authorizes a tokenless upgrade stop. Never downgrade on corruption.
    try {
      const state = JSON.parse(content);
      if (Number.isSafeInteger(state.pid) && state.pid > 0 && Number.isInteger(state.httpPort) &&
        state.httpPort > 0 && state.httpPort <= 65535 && (path === configuration.daemonStateFile
          ? typeof state.controlToken === 'string' && /^[a-f0-9]{64}$/.test(state.controlToken)
          : state.controlToken === undefined)) return state;
    } catch { /* Do not log parse errors containing state or secrets. */ }
    throw new InvalidDaemonStateError(`Invalid daemon state: ${path}`);
  }
  return null;
}

/**
 * Write daemon state to local file (synchronously for atomic operation)
 */
export function writeDaemonState(state: DaemonLocallyPersistedState & { controlToken: string }): void {
  // Publish complete snapshots: readers must not mistake a partial heartbeat for missing auth.
  const tmpFile = `${configuration.daemonStateFile}.${randomUUID()}.tmp`;
  try {
    writeFileSync(tmpFile, JSON.stringify(state, null, 2), { mode: 0o600, flag: 'wx' });
    renameSync(tmpFile, configuration.daemonStateFile);
  } finally {
    if (existsSync(tmpFile)) unlinkSync(tmpFile);
  }
}

/**
 * Clean up daemon state file and lock file
 */
export async function clearDaemonState(): Promise<void> {
  for (const path of [configuration.daemonStateFile, configuration.legacyDaemonStateFile]) {
    if (existsSync(path)) await unlink(path);
  }
  // Also clean up lock file if it exists (for stale cleanup)
  if (existsSync(configuration.daemonLockFile)) {
    try {
      await unlink(configuration.daemonLockFile);
    } catch {
      // Lock file might be held by running daemon, ignore error
    }
  }
}

/**
 * Acquire an exclusive lock file for the daemon.
 * The lock file proves the daemon is running and prevents multiple instances.
 * Returns the file handle to hold for the daemon's lifetime, or null if locked.
 */
export async function acquireDaemonLock(
  maxAttempts: number = 5,
  delayIncrementMs: number = 200
): Promise<FileHandle | null> {
  // Lock creation is atomic INCLUDING the PID payload: the PID is written to
  // a private temp file first and hard-linked into place (link fails with
  // EEXIST exactly like O_EXCL). A lock file therefore never exists in an
  // empty/partially-written state, so any lock without a live-PID payload is
  // unambiguously stale and can be reclaimed immediately.
  const tempPath = `${configuration.daemonLockFile}.${process.pid}.tmp`;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      writeFileSync(tempPath, String(process.pid), { mode: 0o600, flag: 'wx' });
      linkSync(tempPath, configuration.daemonLockFile);
      unlinkSync(tempPath);
      // Hold an open handle for the daemon's lifetime (released by releaseDaemonLock)
      return await open(configuration.daemonLockFile, constants.O_RDONLY);
    } catch (error: any) {
      try {
        unlinkSync(tempPath);
      } catch { }

      if (error.code === 'EEXIST') {
        // Lock file exists, check if its owner is still running
        let lockIsStale = false;
        try {
          const lockPid = readFileSync(configuration.daemonLockFile, 'utf-8').trim();
          const lockPidNumber = Number(lockPid);
          if (!lockPid || !Number.isSafeInteger(lockPidNumber) || lockPidNumber <= 0) {
            lockIsStale = true;
          } else {
            try {
              process.kill(lockPidNumber, 0); // Check if process exists
            } catch {
              lockIsStale = true;
            }
          }
        } catch {
          // Can't read the lock file — corrupted leftovers, reclaim
          lockIsStale = true;
        }

        if (lockIsStale) {
          try {
            unlinkSync(configuration.daemonLockFile);
            continue; // Retry acquisition
          } catch { }
        }
      }

      if (attempt === maxAttempts) {
        return null;
      }
      const delayMs = attempt * delayIncrementMs;
      await new Promise(resolve => setTimeout(resolve, delayMs));
    }
  }
  return null;
}

/**
 * Release daemon lock by closing handle and deleting lock file
 */
export async function releaseDaemonLock(lockHandle: FileHandle): Promise<void> {
  try {
    await lockHandle.close();
  } catch { }

  try {
    if (existsSync(configuration.daemonLockFile)) {
      unlinkSync(configuration.daemonLockFile);
    }
  } catch { }
}

// ─── Session persistence (survives daemon restarts) ───

const persistedSessionSchema = z.object({
  encryptionKey: z.string().min(1),
  encryptionVariant: z.enum(['legacy', 'dataKey']),
  seq: z.number(),
  metadataVersion: z.number(),
  agentStateVersion: z.number(),
  // Older clients may have saved a different set of metadata fields.
  metadata: z.custom<Metadata>(value => value !== null && typeof value === 'object' && !Array.isArray(value)),
  /** When this record was written. Used to reason about PID reuse across boots. */
  savedAt: z.number(),
  /**
   * Last time the session's process was known to be running: stamped when it
   * reports in, and again when it exits. Absent on records written by older
   * versions, which fall back to `savedAt`.
   *
   * This is what expiry is measured from. `savedAt` cannot serve — it is only
   * ever written once, when the session starts, so measuring age from it
   * expires a session on its 14th birthday no matter how heavily it is used.
   */
  lastAliveAt: z.number().optional(),
});

export type PersistedSession = z.infer<typeof persistedSessionSchema>;

function isPersistedSession(value: unknown): value is PersistedSession {
  return persistedSessionSchema.safeParse(value).success;
}

const SESSION_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;

/** Last time this session was known to be running (older records: when it started). */
function lastAliveAt(session: PersistedSession): number {
  return session.lastAliveAt ?? session.savedAt;
}

/**
 * Is the process that was running this session still up?
 *
 * A record written before the current boot cannot be trusted to answer this:
 * a reboot resets the PID space, so an unrelated process may now hold that PID.
 * Records from before the boot are therefore reported as not running — which is
 * true, since nothing survives a reboot.
 */
function isSessionProcessRunning(session: PersistedSession): boolean {
  const pid = session.metadata?.hostPid;
  if (!Number.isSafeInteger(pid) || pid! <= 0) return false;
  if (session.savedAt < Date.now() - os.uptime() * 1000) return false;
  try {
    process.kill(pid!, 0);
    return true;
  } catch (error) {
    // Permission failures do not prove death. Keep the record so a resume
    // cannot lose its only warning about a possibly live detached owner.
    return (error as NodeJS.ErrnoException).code !== 'ESRCH';
  }
}

function readSessionRecords(): Record<string, unknown> {
  let contents: string;
  try {
    contents = readFileSync(configuration.sessionsFile, 'utf-8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw error;
  }

  // Parser errors may quote a record containing an encryption key.
  let data;
  try {
    data = JSON.parse(contents);
  } catch {
    throw new Error('Invalid JSON in sessions.json');
  }
  if (!data?.sessions || typeof data.sessions !== 'object' || Array.isArray(data.sessions)) {
    throw new Error('Expected a sessions map in sessions.json');
  }
  return data.sessions;
}

function retainSession(session: PersistedSession, now: number): boolean {
  // Even an old record can hold the only re-adoption key for a live session.
  return isSessionProcessRunning(session) || now - lastAliveAt(session) < SESSION_MAX_AGE_MS;
}

export function readPersistedSessions(): Record<string, PersistedSession> {
  try {
    const now = Date.now();
    const sessions: Record<string, PersistedSession> = Object.create(null);
    for (const [id, record] of Object.entries(readSessionRecords())) {
      if (isPersistedSession(record) && retainSession(record, now)) sessions[id] = record;
    }
    return sessions;
  } catch {
    return {};
  }
}

/**
 * Record that a session's process has stopped, so its expiry is measured from
 * now rather than from whenever it started.
 */
export function markSessionStopped(sessionId: string): void {
  try {
    // The process has already exited, so expiry filtering could hide the very
    // record whose retention window needs to start now.
    const records = readSessionRecords();
    const session = records[sessionId];
    if (!isPersistedSession(session)) return;
    writeSessionRecord(records, sessionId, { ...session, lastAliveAt: Date.now() });
  } catch (error) {
    logger.debug(`[PERSISTENCE] Failed to mark session ${sessionId} stopped:`, error);
  }
}

function writeSessionRecord(records: Record<string, unknown>, sessionId: string, session: PersistedSession): void {
  const now = Date.now();
  // Leave unrecognized records on disk so a write cannot destroy recoverable keys.
  for (const [id, record] of Object.entries(records)) {
    if (isPersistedSession(record) && !retainSession(record, now)) delete records[id];
  }
  const sessions = { ...records, [sessionId]: session };
  const tmpFile = configuration.sessionsFile + '.tmp';
  writeFileSync(tmpFile, JSON.stringify({ sessions }, null, 2), { mode: 0o600 });
  renameSync(tmpFile, configuration.sessionsFile);
}

export function persistSession(sessionId: string, session: PersistedSession): void {
  try {
    writeSessionRecord(readSessionRecords(), sessionId, session);
  } catch (error) {
    logger.warn(`[PERSISTENCE] Failed to persist session ${sessionId}:`, error);
  }
}
