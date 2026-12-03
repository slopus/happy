import { afterEach, describe, expect, it, vi } from 'vitest';

// This test owns the existing native bridge boundary; the Web path is tested
// separately against real WebCrypto and an independently encrypted packet.
vi.mock('rn-encryption', () => ({
    decryptAsyncAES: vi.fn(async () => ' \n{"native":true}\n '),
    encryptAsyncAES: vi.fn(),
}));
vi.mock('@/encryption/libsodium', () => ({}));
vi.mock('@/encryption/libsodium.lib', () => ({ default: {} }));

import { decryptAsyncAES } from 'rn-encryption';
import { AES256Encryption } from './encryptor';

afterEach(() => vi.clearAllMocks());

describe('native AES session adapter', () => {
    it('preserves the existing Base64 bridge arguments for offset byte views', async () => {
        const encrypted = new Uint8Array([91, 0, 1, 2, 3, 4, 92]).subarray(1, 6);
        const encryption = new AES256Encryption(Uint8Array.from({ length: 32 }, (_, index) => index));

        expect(await encryption.decrypt([encrypted])).toEqual([{ native: true }]);
        expect(decryptAsyncAES).toHaveBeenCalledWith('AQIDBA==', 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=');
    });

    it('contains native bridge rejection and continues later packet decryption', async () => {
        vi.mocked(decryptAsyncAES).mockRejectedValueOnce(new Error('invalid GCM tag'));
        const encryption = new AES256Encryption(new Uint8Array(32));

        expect(await encryption.decrypt([new Uint8Array([0, 1]), new Uint8Array([0, 2])]))
            .toEqual([null, { native: true }]);
    });
});
