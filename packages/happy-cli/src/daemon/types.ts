/**
 * Daemon-specific types (not related to API/server communication)
 */

import { Metadata } from '@/api/types';
import { ChildProcess } from 'child_process';

export interface SessionEncryptionData {
  encryptionKey: Uint8Array;
  encryptionVariant: 'legacy' | 'dataKey';
  seq: number;
  metadataVersion: number;
  agentStateVersion: number;
}

export interface ScheduledWorkerRuntimeClaim {
  perTurnPermissions: 1;
  instanceId: string;
  sandboxEnabled: boolean;
  processStartTime: string | null;
}

/**
 * Session tracking for daemon
 */
export interface TrackedSession {
  startedBy: 'daemon' | string;
  happySessionId?: string;
  happySessionMetadataFromLocalWebhook?: Metadata;
  encryption?: SessionEncryptionData;
  /** Only the fresh worker's local startup receipt, never restored from persisted metadata. */
  independentSelection?: import('./independentSelection').SelectionReceipt;
  /** Daemon-memory-only capability attestation from live /session-started IPC (never loaded from server or disk). */
  scheduledRuntime?: ScheduledWorkerRuntimeClaim;
  /** Suppress session auto-resume alerts and recovery for ephemeral or dedicated scheduled workers. */
  suppressAutoResume?: boolean;
  /** Daemon-memory-only verified owner record (from encrypted RPC recovery or authenticated /session-started IPC). */
  verifiedOwner?: { processStartTime: string | null };
  /** Daemon-memory-only per-session random control secret issued on /session-started to bind legacy callers. */
  controlSecret?: string;
  /** One-time per-child secret passed via child env to cryptographically authenticate /session-started. */
  expectedAttestationToken?: string;
  /** Authorized target session ID when daemon intentionally spawns a reconnect replacement; undefined for fresh spawns. */
  expectedSessionId?: string;
  pid: number;
  childProcess?: ChildProcess;
  error?: string;
  directoryCreated?: boolean;
  message?: string;
  /** tmux session identifier (format: session:window) */
  tmuxSessionId?: string;
}