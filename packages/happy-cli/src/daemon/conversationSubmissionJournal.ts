import { createHash, randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { join, dirname, isAbsolute } from 'node:path';
import { z } from 'zod';
import { QueueConversationInputRequestSchema, ConversationSubmissionStateSchema, ConversationWriteGuardSchema, ConversationPrepareResponseSchema,
    type QueueConversationInputRequest, type ConversationSubmissionState } from '@slopus/happy-wire';
import { encryptBlob, decryptBlob } from '@/api/encryption';
import { deriveKey } from '@/utils/deriveKey';
import { AsyncLock } from '@/utils/lock';

const postMessage = z.object({ localId: z.string().min(1).max(256), content: z.string().min(1),
    conversationGuard: ConversationWriteGuardSchema }).strict();
const journalSchema = z.object({ version: z.literal(1), request: QueueConversationInputRequestSchema,
    inputHash: z.string().regex(/^[a-f0-9]{64}$/), state: ConversationSubmissionStateSchema,
    phase: z.enum(['accepted', 'preparing', 'prepared', 'posting', 'delivered', 'committed', 'cancelled']),
    sourceSeq: z.number().int().nonnegative(),
    guardRefreshCount: z.union([z.literal(0), z.literal(1)]).optional(),
    prepared: ConversationPrepareResponseSchema.optional(),
    messages: z.array(postMessage).min(1).max(100).optional(),
    receipts: z.array(z.object({ localId: z.string(), seq: z.number().int().positive(), id: z.string().optional() }).strict()).optional(),
}).strict().superRefine((entry, context) => {
    if (['posting', 'delivered', 'committed'].includes(entry.phase) && (!entry.messages || !entry.prepared
        || JSON.stringify(entry.messages.map(message => message.localId)) !== JSON.stringify(entry.request.localIds))) {
        context.addIssue({ code: 'custom', message: 'Missing frozen conversation delivery proof' });
    }
    if (['delivered', 'committed'].includes(entry.phase) && (!entry.receipts || entry.receipts.length !== entry.request.localIds.length
        || new Set(entry.receipts.map(receipt => receipt.localId)).size !== entry.request.localIds.length
        || entry.request.localIds.some(id => !entry.receipts!.some(receipt => receipt.localId === id)))) {
        context.addIssue({ code: 'custom', message: 'Incomplete conversation delivery receipt' });
    }
});
export type ConversationSubmissionJournalEntry = z.infer<typeof journalSchema>;
export const conversationSubmissionKey = (rootId: string, requestId: string) => createHash('sha256').update(JSON.stringify([rootId, requestId])).digest('hex');
export const conversationSubmissionHash = (request: QueueConversationInputRequest) => createHash('sha256').update(JSON.stringify(QueueConversationInputRequestSchema.parse(request))).digest('hex');
const MAX_FILE_BYTES = 96 * 1024 * 1024;
const MAX_TOTAL_BYTES = 256 * 1024 * 1024;

/** Account/machine scoped encrypted intent and exact POST bytes. No grants or login material. */
export async function createConversationSubmissionJournal(options: { directory: string; encryptionKey: Uint8Array; serverUrl: string; machineId: string }) {
    const key = await deriveKey(options.encryptionKey, 'Happy Conversation Submission', ['storage', options.serverUrl, options.machineId]);
    if (!isAbsolute(options.directory)) throw new Error('Conversation submission directory must be absolute');
    const firstCreated = await fs.mkdir(options.directory, { recursive: true, mode: 0o700 });
    const stat = await fs.lstat(options.directory);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Unsafe conversation submission directory');
    await fs.chmod(options.directory, 0o700);
    if (firstCreated) {
        // File fsync and leaf-directory fsync do not persist a newly created
        // parent entry. Flush the created chain and its first existing parent.
        const stop = dirname(firstCreated);
        for (let path = options.directory;; path = dirname(path)) {
            const directory = await fs.open(path, 'r');
            try { await directory.sync(); } finally { await directory.close(); }
            if (path === stop || dirname(path) === path) break;
        }
    }
    const writes = new AsyncLock();
    // Only this daemon holds the machine lock. Unrenamed files were never
    // accepted, and retaining them across crashes would bypass the disk bound.
    for (const name of await fs.readdir(options.directory)) if (/^[a-f0-9]{64}\.enc\.[a-f0-9-]{36}\.tmp$/.test(name)) {
        await fs.unlink(join(options.directory, name));
    }
    async function read(name: string): Promise<ConversationSubmissionJournalEntry> {
        const path = join(options.directory, name);
        const stat = await fs.lstat(path);
        if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_FILE_BYTES) throw new Error('Unsafe conversation submission record');
        const raw = decryptBlob(await fs.readFile(path), key);
        if (!raw) throw new Error('Cannot authenticate conversation submission');
        let entry: ConversationSubmissionJournalEntry;
        try { entry = journalSchema.parse(JSON.parse(Buffer.from(raw).toString('utf8'))); }
        catch { throw new Error('Invalid conversation submission record'); }
        if (name !== `${conversationSubmissionKey(entry.request.record.rootId, entry.request.record.requestId)}.enc`
            || entry.inputHash !== conversationSubmissionHash(entry.request)
            || JSON.stringify(entry.state.localIds) !== JSON.stringify(entry.request.localIds)
            || Object.entries(entry.request.record).some(([field, value]) => entry.state[field as keyof ConversationSubmissionState] !== value)) {
            throw new Error('Conversation submission identity changed');
        }
        return entry;
    }
    return {
        async load(): Promise<ConversationSubmissionJournalEntry[]> {
            const names = (await fs.readdir(options.directory)).filter(name => /^[a-f0-9]{64}\.enc$/.test(name));
            if (names.length > 1000) throw new Error('Conversation submission journal limit exceeded');
            const entries: ConversationSubmissionJournalEntry[] = [];
            for (const name of names) entries.push(await read(name));
            return entries;
        },
        async save(value: ConversationSubmissionJournalEntry): Promise<void> {
            return writes.inLock(async () => {
            journalSchema.parse(value);
            const bytes = Buffer.from(JSON.stringify(value));
            if (bytes.length > MAX_FILE_BYTES - 40) throw new Error('Conversation submission record limit exceeded');
            const path = join(options.directory, `${conversationSubmissionKey(value.request.record.rootId, value.request.record.requestId)}.enc`);
            const names = (await fs.readdir(options.directory)).filter(name => /^[a-f0-9]{64}\.enc$/.test(name));
            const destination = path.slice(options.directory.length + 1);
            if (!names.includes(destination) && names.length >= 1000) throw new Error('Conversation submission journal limit exceeded');
            let bytesElsewhere = 0;
            for (const name of names) if (name !== destination) bytesElsewhere += (await fs.lstat(join(options.directory, name))).size;
            if (bytesElsewhere + bytes.length + 40 > MAX_TOTAL_BYTES) throw new Error('Conversation submission storage limit exceeded');
            const temporary = `${path}.${randomUUID()}.tmp`;
            try {
                const file = await fs.open(temporary, 'wx', 0o600);
                try { await file.writeFile(encryptBlob(bytes, key)); await file.sync(); } finally { await file.close(); }
                await fs.rename(temporary, path);
                const directory = await fs.open(options.directory, 'r');
                try { await directory.sync(); } finally { await directory.close(); }
            } finally { await fs.unlink(temporary).catch(() => {}); }
            });
        },
    };
}

export type ConversationSubmissionJournal = Awaited<ReturnType<typeof createConversationSubmissionJournal>>;
