import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { mkdir, readdir, open, link, rm, lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { GoalAssociationStateSchema, type GoalAssociationState } from '@slopus/happy-wire';

const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const RecordSchema = z.object({ association: GoalAssociationStateSchema, requestId: z.string(), inputHash: z.string() }).strict();
type Record = z.infer<typeof RecordSchema>;
export class GoalAssociationError extends Error {
    constructor(public code: 'CONFLICT' | 'REQUEST_REUSED' | 'UNAVAILABLE' | 'FORBIDDEN', message: string) { super(message); }
}

/** A revision is committed by one exclusive hard link. No mutable head, locks, timers or stale lock recovery. */
export function createGoalAssociationStore(storage: string, options: {
    platform?: NodeJS.Platform;
    syncDirectory?: (folder: string) => Promise<void>;
} = {}) {
    const platform = options.platform ?? process.platform;
    const syncDirectory = options.syncDirectory ?? (async (folder: string) => {
        const directoryHandle = await open(folder, 'r');
        try { await directoryHandle.sync(); } finally { await directoryHandle.close(); }
    });
    const root = join(storage, 'associations-v1');
    const directory = (sessionId: string) => join(root, hash(sessionId));
    const records = async (sessionId: string): Promise<Record[]> => {
        const folder = directory(sessionId);
        const info = await lstat(folder).catch((e: NodeJS.ErrnoException) => { if (e.code === 'ENOENT') return null; throw e; });
        if (!info) return [];
        if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('Invalid association directory');
        const files = (await readdir(folder)).filter(x => /^\d{12}\.json$/.test(x)).sort();
        if (files.length > 10000) throw new Error('Association history limit reached');
        const result: Record[] = [];
        for (const name of files) {
            const file = await open(join(folder, name), constants.O_RDONLY | constants.O_NOFOLLOW);
            let value: Record;
            try {
                const info = await file.stat();
                if (!info.isFile() || info.size > 65536) throw new Error('Invalid association record size');
                value = RecordSchema.parse(JSON.parse(await file.readFile('utf8')));
            } finally { await file.close(); }
            if (value.association.sessionId !== sessionId || value.association.revision !== result.length + 1) throw new Error('Invalid association history');
            result.push(value);
        }
        return result;
    };
    const read = async (sessionId: string) => (await records(sessionId)).at(-1)?.association;
    return {
        read,
        async replay(sessionId: string, requestId: string, inputHash: string) {
            const existing = await records(sessionId), prior = existing.find(x => x.requestId === requestId);
            if (!prior) return undefined;
            if (prior.inputHash !== inputHash) throw new GoalAssociationError('REQUEST_REUSED', 'requestId already belongs to a different association change');
            return { association: existing.at(-1)!.association, appliedRevision: prior.association.revision, replayed: true };
        },
        async currentSessions() {
            const names = await readdir(root).catch((e: NodeJS.ErrnoException) => { if (e.code === 'ENOENT') return []; throw e; });
            if (names.length > 20000) throw new Error('Association session limit reached');
            const result: GoalAssociationState[] = [];
            for (const name of names.filter(x => /^[a-f0-9]{64}$/.test(x))) {
                const folder = join(root, name), info = await lstat(folder);
                if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('Invalid association directory');
                const files = (await readdir(folder)).filter(x => /^\d{12}\.json$/.test(x)).sort();
                if (!files.length) continue;
                const file = await open(join(folder, files.at(-1)!), constants.O_RDONLY | constants.O_NOFOLLOW);
                try {
                    const info = await file.stat(); if (!info.isFile() || info.size > 65536) throw new Error('Invalid association record');
                    const value = RecordSchema.parse(JSON.parse(await file.readFile('utf8'))).association;
                    if (hash(value.sessionId) !== name) throw new Error('Invalid association owner');
                    result.push(value);
                } finally { await file.close(); }
            }
            return result;
        },
        async change(input: { sessionId: string; requestId: string; expectedRevision: number; inputHash: string }, next: Omit<GoalAssociationState, 'revision'>) {
            const existing = await records(input.sessionId);
            const prior = existing.find(x => x.requestId === input.requestId);
            if (prior) {
                if (prior.inputHash !== input.inputHash) throw new GoalAssociationError('REQUEST_REUSED', 'requestId already belongs to a different association change');
                return { association: existing.at(-1)!.association, appliedRevision: prior.association.revision, replayed: true };
            }
            if ((existing.at(-1)?.association.revision ?? 0) !== input.expectedRevision) throw new GoalAssociationError('CONFLICT', 'Association changed. Read the latest association before editing.');
            if (existing.length >= 10000) throw new GoalAssociationError('UNAVAILABLE', 'Association history limit reached');
            const record = RecordSchema.parse({ association: { ...next, revision: input.expectedRevision + 1 }, requestId: input.requestId, inputHash: input.inputHash });
            const folder = directory(input.sessionId); await mkdir(folder, { recursive: true, mode: 0o700 });
            if ((await lstat(folder)).isSymbolicLink()) throw new Error('Invalid association directory');
            const temporary = join(folder, `.${randomUUID()}.tmp`), path = join(folder, String(record.association.revision).padStart(12, '0') + '.json');
            const file = await open(temporary, 'wx', 0o600);
            try { await file.writeFile(JSON.stringify(record)); await file.sync(); } finally { await file.close(); }
            let collided = false;
            try { await link(temporary, path); }
            catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e; collided = true; }
            finally { await rm(temporary, { force: true }); }
            // Windows cannot FlushFileBuffers on a directory opened with Node's read-only flags.
            // File bytes are synced before the exclusive link on every platform; POSIX also syncs the directory entry.
            if (!collided && platform !== 'win32') await syncDirectory(folder);
            if (collided) {
                const current = await records(input.sessionId), duplicate = current.find(x => x.requestId === input.requestId);
                if (!duplicate) throw new GoalAssociationError('CONFLICT', 'Association changed while saving');
                if (duplicate.inputHash !== input.inputHash) throw new GoalAssociationError('REQUEST_REUSED', 'requestId already belongs to a different association change');
                return { association: current.at(-1)!.association, appliedRevision: duplicate.association.revision, replayed: true };
            }
            // A replay always projects the latest durable state, never an old receipt over a newer edit.
            return { association: (await read(input.sessionId))!, appliedRevision: record.association.revision, replayed: false };
        },
    };
}
