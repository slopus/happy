import { Prisma } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ transaction: vi.fn(), delay: vi.fn() }));
vi.mock('@/storage/db', () => ({ db: { $transaction: mocks.transaction } }));
vi.mock('@/utils/delay', () => ({ delay: mocks.delay }));
import { afterTx, inTx } from './inTx';
const known = (code: string, sqlstate?: string) => new Prisma.PrismaClientKnownRequestError('database operation failed', {
    code, clientVersion: '6.19.2', ...(sqlstate ? { meta: { code: sqlstate } } : {}),
});
beforeEach(() => {
    vi.clearAllMocks();
    mocks.delay.mockResolvedValue(undefined);
    mocks.transaction.mockImplementation(async callback => callback({}));
});
describe('serializable transaction retries', () => {
    it.each([['P2034', undefined], ['P2010', '40001'], ['P2010', '40P01']])('retries %s/%s and emits only the successful transaction callbacks', async (code, sqlstate) => {
        let attempt = 0; const effects: string[] = [];
        const value = await inTx(async tx => {
            const current = ++attempt;
            afterTx(tx, () => { effects.push(`committed-${current}`); });
            if (current === 1) throw known(code!, sqlstate);
            return 'stored';
        });
        expect(value).toBe('stored');
        expect(attempt).toBe(2);
        expect(effects).toEqual(['committed-2']);
    });
    it.each(['23505', '42P01', '40000'])('does not retry unrelated raw SQLSTATE %s', async sqlstate => {
        let attempts = 0;
        await expect(inTx(async () => { attempts++; throw known('P2010', sqlstate); })).rejects.toMatchObject({ code: 'P2010' });
        expect(attempts).toBe(1);
    });
    it('does not trust a plain error shaped like a database error', async () => {
        let attempts = 0;
        const error = { code: 'P2010', meta: { code: '40001' } };
        await expect(inTx(async () => { attempts++; throw error; })).rejects.toBe(error);
        expect(attempts).toBe(1);
    });
    it('preserves the existing retry bound for repeated raw serialization failures', async () => {
        let attempts = 0;
        await expect(inTx(async () => { attempts++; throw known('P2010', '40001'); })).rejects.toMatchObject({ code: 'P2010' });
        expect(attempts).toBe(4);
    });
});
