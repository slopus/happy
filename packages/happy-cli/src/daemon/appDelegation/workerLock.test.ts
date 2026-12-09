import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { acquireMachineLock, processAlive } from './workerLock';

async function allocateMachineLockFixture() {
    // Machine identities map into a finite TCP port range shared with other
    // tests. Allocate a new resource on collision; keep ownership assertions
    // below bound to the one identity whose kernel lock was acquired.
    for (let attempt = 0; attempt < 32; attempt++) {
        const id = `${randomUUID()}-${attempt}`;
        const release = await acquireMachineLock(id, () => {});
        if (release) return { id, release };
    }
    throw new Error('Machine lock fixture unavailable: could not allocate a free TCP ownership lock for 32 distinct test identities');
}

describe('machine execution ownership', () => {
    it('blocks a second worker until the first finishes cleanup', async () => {
        const { id, release } = await allocateMachineLockFixture();
        expect(release).not.toBeNull();
        try { expect(await acquireMachineLock(id, () => {})).toBeNull(); }
        finally { await release?.(); }
        const next = await acquireMachineLock(id, () => {});
        expect(next).not.toBeNull();
        await next?.();
    });
    it('treats live or invalid process identities as unsafe for recovery', () => {
        expect(processAlive(process.pid)).toBe(true);
        expect(processAlive(NaN)).toBe(true);
        expect(processAlive(0)).toBe(true);
        expect(processAlive(-1)).toBe(true);
    });
});
