import { createHash, randomUUID } from 'node:crypto';
import { closeSync, existsSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { z } from 'zod';
import {
    SessionMailDeliveryFailureReasonSchema,
    SessionMailKindSchema,
    type SessionMailDeliveryFailureReason,
    type SessionMailKind,
} from '@slopus/happy-wire';
import { logger } from '@/ui/logger';

export const MAX_STORED_SESSION_MAILS = 500;
export const MAX_STORED_SESSION_LINKS = 500;
export const MAX_STORED_DONE_KEYS = 1_000;
export const MAX_STORED_KEEP_OPEN = 500;
export const MAX_STORED_HUMAN_RESETS = 500;

const safeId = z.string().trim().min(1).max(128).regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/);
const timestamp = z.number().int().nonnegative().max(8_640_000_000_000_000);

/** Compact mail metadata only (bodies are omitted; idempotency uses inputHash) so mailbox.json stays bounded well under MAILBOX_MAX_BYTES. */
const storedMailRecordSchema = z.object({
    mailId: safeId,
    requestId: safeId,
    inputHash: z.string().regex(/^[a-f0-9]{64}$/),
    kind: SessionMailKindSchema,
    fromSessionId: safeId,
    fromTitle: z.string().max(200).optional(),
    fromAgent: z.string().max(64).optional(),
    toSessionId: safeId,
    taskId: safeId.optional(),
    taskVersion: z.number().int().positive().optional(),
    replyToMailId: safeId.optional(),
    subject: z.string().min(1).max(200),
    autoFallback: z.boolean().optional(),
    hopCount: z.number().int().nonnegative().max(10),
    delivered: z.boolean(),
    reason: SessionMailDeliveryFailureReasonSchema.optional(),
    createdAt: timestamp,
}).strict();

const storedSessionLinkSchema = z.object({
    childSessionId: safeId,
    parentSessionId: safeId,
    source: z.enum(['delegation', 'independent']),
    taskId: safeId.optional(),
    title: z.string().max(200).optional(),
    agent: z.string().max(64).optional(),
    createdAt: timestamp,
}).strict();

const storedMailboxStateSchema = z.object({
    version: z.literal(1),
    mails: z.array(storedMailRecordSchema).max(MAX_STORED_SESSION_MAILS),
    doneMailByTaskVersion: z.record(z.string(), safeId),
    links: z.array(storedSessionLinkSchema).max(MAX_STORED_SESSION_LINKS),
    keepOpenSessionIds: z.array(safeId).max(MAX_STORED_KEEP_OPEN),
    humanResetAtBySession: z.record(safeId, timestamp).optional(),
}).strict();

export type StoredSessionMailRecord = {
    mailId: string;
    requestId: string;
    inputHash: string;
    kind: SessionMailKind;
    fromSessionId: string;
    fromTitle?: string;
    fromAgent?: string;
    toSessionId: string;
    taskId?: string;
    taskVersion?: number;
    replyToMailId?: string;
    subject: string;
    autoFallback?: boolean;
    hopCount: number;
    delivered: boolean;
    reason?: SessionMailDeliveryFailureReason;
    createdAt: number;
};

export type StoredSessionLink = z.infer<typeof storedSessionLinkSchema>;
export type StoredMailboxState = z.infer<typeof storedMailboxStateSchema>;

const MAILBOX_FILENAME = 'mailbox.json';
const MAILBOX_MAX_BYTES = 32 * 1024 * 1024;

function ensureDirectory(directory: string): void {
    if (!isAbsolute(directory)) throw new Error('Session mailbox storage directory must be absolute');
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    const stat = lstatSync(directory);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Session mailbox directory must be a real directory');
}

function writeJsonAtomic(directory: string, filename: string, value: unknown): void {
    ensureDirectory(directory);
    const serialized = JSON.stringify(value);
    if (Buffer.byteLength(serialized, 'utf8') > MAILBOX_MAX_BYTES) {
        throw new Error('Session mailbox state exceeds storage limit');
    }
    const target = join(directory, filename);
    const temporary = `${target}.${randomUUID()}.tmp`;
    try {
        writeFileSync(temporary, serialized, { flag: 'wx', mode: 0o600 });
        const fd = openSync(temporary, 'r');
        try { fsyncSync(fd); } finally { closeSync(fd); }
        renameSync(temporary, target);
    } finally {
        if (existsSync(temporary)) unlinkSync(temporary);
    }
}

function readJsonSafe(directory: string, filename: string): unknown | null {
    const target = join(directory, filename);
    let stat;
    try {
        stat = lstatSync(target);
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw error;
    }
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAILBOX_MAX_BYTES) {
        throw new Error('Unsafe session mailbox record');
    }
    return JSON.parse(readFileSync(target, 'utf8'));
}

export function sessionMailInputHash(value: unknown): string {
    return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

export function doneMailKey(taskId: string, version: number): string {
    return `${taskId}:${version}`;
}

export function emptyMailboxState(): StoredMailboxState {
    return {
        version: 1,
        mails: [],
        doneMailByTaskVersion: {},
        links: [],
        keepOpenSessionIds: [],
        humanResetAtBySession: {},
    };
}

function boundedState(state: StoredMailboxState): StoredMailboxState {
    const mails = state.mails.slice(-MAX_STORED_SESSION_MAILS);
    const links = state.links.slice(-MAX_STORED_SESSION_LINKS);
    const keepOpenSessionIds = [...new Set(state.keepOpenSessionIds)].slice(-MAX_STORED_KEEP_OPEN);
    const doneEntries = Object.entries(state.doneMailByTaskVersion);
    const doneMailByTaskVersion = doneEntries.length > MAX_STORED_DONE_KEYS
        ? Object.fromEntries(doneEntries.slice(-MAX_STORED_DONE_KEYS))
        : { ...state.doneMailByTaskVersion };
    const resetEntries = Object.entries(state.humanResetAtBySession ?? {});
    const humanResetAtBySession = resetEntries.length > MAX_STORED_HUMAN_RESETS
        ? Object.fromEntries(resetEntries.sort((a, b) => a[1] - b[1]).slice(-MAX_STORED_HUMAN_RESETS))
        : { ...(state.humanResetAtBySession ?? {}) };
    return {
        version: 1,
        mails,
        doneMailByTaskVersion,
        links,
        keepOpenSessionIds,
        humanResetAtBySession,
    };
}

export function createSessionMailboxStore(directory: string) {
    ensureDirectory(directory);
    return {
        directory,
        load(): StoredMailboxState {
            try {
                const raw = readJsonSafe(directory, MAILBOX_FILENAME);
                if (raw === null) return emptyMailboxState();
                return storedMailboxStateSchema.parse(raw);
            } catch (error) {
                logger.warn('[SESSION MAILBOX] Unreadable mailbox.json; starting with clean in-memory state', {
                    path: join(directory, MAILBOX_FILENAME),
                    reason: error instanceof Error ? error.message : String(error),
                });
                return emptyMailboxState();
            }
        },
        save(state: StoredMailboxState): StoredMailboxState {
            const normalized = storedMailboxStateSchema.parse(boundedState(state));
            writeJsonAtomic(directory, MAILBOX_FILENAME, normalized);
            return normalized;
        },
    };
}
