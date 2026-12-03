import { afterEach, describe, expect, it, vi } from 'vitest';
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createConversationSubmissionJournal, conversationSubmissionHash, type ConversationSubmissionJournalEntry as Entry } from './conversationSubmissionJournal';

const cleanups: Array<() => Promise<unknown>> = [];
afterEach(async () => { vi.restoreAllMocks(); for (const run of cleanups.splice(0)) await run(); });
function entry(): Entry {
    const requestId = randomUUID();
    const request: Entry['request'] = { action: 'enqueue', record: { rootId: 'root', sourceId: 'source', targetId: 'target', requestId },
        localIds: ['text'], transportEnvelope: 'SECRET-SEALED-TRANSPORT', configuration: { agent: 'codex', permissionMode: 'yolo' },
        expectedWorkerPid: 123, contextId: randomUUID(), contextSha256: 'a'.repeat(64),
        liveContextSources: [{ sessionId: 'source', throughSeq: 10, afterSeq: 0, identity: 'private-source-identity' }] };
    return { version: 1, request, inputHash: conversationSubmissionHash(request), phase: 'accepted', sourceSeq: 10,
        state: { ...request.record, localIds: ['text'], status: 'accepted', revision: 1, updatedAt: 1, deliveryConfirmed: false } };
}
async function fixture() {
    const directory = await fs.mkdtemp(join(tmpdir(), 'conversation-input-journal-'));
    cleanups.push(() => fs.rm(directory, { recursive: true, force: true }));
    const options = { directory, encryptionKey: new Uint8Array(32).fill(7), serverUrl: 'http://private-relay', machineId: 'machine' };
    return { directory, options, journal: await createConversationSubmissionJournal(options) };
}
describe('encrypted durable conversation journal', () => {
    it('authenticates and recovers exact accepted intent after restart without leaving plaintext or credentials', async () => {
        const f = await fixture(); const value = entry(); await f.journal.save(value);
        const [name] = await fs.readdir(f.directory); const bytes = await fs.readFile(join(f.directory, name));
        expect(bytes.includes(Buffer.from('SECRET'))).toBe(false); expect(bytes.includes(Buffer.from('private-source-identity'))).toBe(false);
        expect((await fs.stat(join(f.directory, name))).mode & 0o777).toBe(0o600);
        expect((await fs.stat(f.directory)).mode & 0o777).toBe(0o700);
        expect(await (await createConversationSubmissionJournal(f.options)).load()).toEqual([value]);
        await expect((await createConversationSubmissionJournal({ ...f.options, encryptionKey: new Uint8Array(32).fill(8) })).load()).rejects.toThrow('authenticate');
        const modified = Buffer.from(bytes); modified[modified.length - 1] ^= 1; await fs.writeFile(join(f.directory, name), modified);
        await expect(f.journal.load()).rejects.toThrow('authenticate');
    });
    it('does not overwrite an accepted record with an incomplete posting/delivery proof', async () => {
        const f = await fixture(); const value = entry(); await f.journal.save(value);
        await expect(f.journal.save({ ...value, phase: 'posting' })).rejects.toThrow();
        await expect(f.journal.save({ ...value, phase: 'delivered' })).rejects.toThrow();
        expect(await f.journal.load()).toEqual([value]);
    });
    it('rejects the 1001st record before writing while keeping the prior accepted receipt readable', async () => {
        const f = await fixture(); const original = entry(); await f.journal.save(original);
        const names = await fs.readdir(f.directory);
        const listing = Array.from({ length: 1000 }, (_, index) => `${index.toString(16).padStart(64, '0')}.enc`);
        listing[0] = names[0];
        const readdir = vi.spyOn(fs, 'readdir').mockResolvedValue(listing as any);
        await expect(f.journal.save(entry())).rejects.toThrow('journal limit');
        readdir.mockRestore();
        expect(await fs.readdir(f.directory)).toEqual(names); expect(await f.journal.load()).toEqual([original]);
    });
    it('serializes concurrent admissions so the total byte limit cannot be exceeded by two roots', async () => {
        const f = await fixture();
        const originalStat = fs.lstat.bind(fs);
        const stat = vi.spyOn(fs, 'lstat').mockImplementation((async (path: any, ...options: any[]) => {
            const value = await (originalStat as any)(path, ...options);
            if (String(path).endsWith('.enc')) value.size = 256 * 1024 * 1024;
            return value;
        }) as any);
        const results = await Promise.allSettled([f.journal.save(entry()), f.journal.save(entry())]);
        stat.mockRestore();
        expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
        expect(results.filter(result => result.status === 'rejected')).toHaveLength(1);
        expect(await f.journal.load()).toHaveLength(1);
    });
});
