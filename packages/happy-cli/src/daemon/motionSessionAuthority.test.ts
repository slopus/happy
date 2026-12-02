import { describe, expect, it, vi } from 'vitest';
import { createMotionSessionResolver } from './motionSessionAuthority';

function fixture(variant: 'legacy' | 'dataKey' = 'dataKey') {
    let retained = { encryption: { encryptionKey: new Uint8Array(32).fill(7), encryptionVariant: variant },
        happySessionMetadataFromLocalWebhook: { path: '/owned', machineId: 'machine' } };
    const read = vi.fn(async () => ({ id: 'session', metadata: { path: '/owned', machineId: 'machine' } }));
    const resolve = createMotionSessionResolver({ machineId: 'machine', serverUrl: 'https://server.test',
        retained: id => id === 'session' ? retained : undefined, read });
    return { resolve, read, changeKey() { retained.encryption.encryptionKey = new Uint8Array(32).fill(9); },
        changePath() { retained.happySessionMetadataFromLocalWebhook.path = '/different'; } };
}

describe('fresh motion session authority', () => {
    it.each(['legacy', 'dataKey'] as const)('authorizes a retained %s session without a client directory', async variant => {
        const f = fixture(variant);
        const result = await f.resolve('session');
        expect(result).toMatchObject({ id: 'session', metadata: { machineId: 'machine', path: '/owned' } });
        expect(result.authority).toMatch(/^[a-f0-9]{64}$/);
        expect(f.read).toHaveBeenCalledExactlyOnceWith('session');
        expect(f.resolve.currentAuthority('session')).toBe(result.authority);
        expect(f.resolve.currentAuthority('unknown')).toBeUndefined();
    });
    it('rejects unknown sessions before fetching or decrypting their state', async () => {
        const f = fixture(); await expect(f.resolve('unknown')).rejects.toThrow('not retained');
        expect(f.read).not.toHaveBeenCalled();
    });
    it.each(['key', 'path'])('rejects a retained %s change during the fresh read', async change => {
        const f = fixture();
        f.read.mockImplementationOnce(async () => { if (change === 'key') f.changeKey(); else f.changePath();
            return { id: 'session', metadata: { path: '/owned', machineId: 'machine' } }; });
        await expect(f.resolve('session')).rejects.toThrow('owner changed');
    });
    it.each([{ id: 'different', path: '/owned', machineId: 'machine' },
        { id: 'session', path: '/owned', machineId: 'foreign' },
        { id: 'session', path: '/another', machineId: 'machine' }])('rejects a mismatched fresh owner %j', async row => {
        const f = fixture(); f.read.mockResolvedValueOnce({ id: row.id, metadata: { path: row.path, machineId: row.machineId } });
        await expect(f.resolve('session')).rejects.toThrow();
    });
});
