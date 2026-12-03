import { afterEach, describe, expect, it, vi } from 'vitest';

// Resolve the same platform module Metro selects for Web. The unused native
// sodium module cannot execute in Node and is unrelated to this AES boundary.
vi.mock('@/encryption/aes', () => import('../../encryption/aes.web'));
vi.mock('@/encryption/libsodium', () => ({}));
vi.mock('@/encryption/libsodium.lib', () => ({ default: {} }));

import { AES256Encryption } from './encryptor';

// Fixed AES-GCM combined packet produced independently with Node createCipheriv:
// key = bytes 0..31, IV = bytes 0..11, UTF-8 JSON, followed by a 16-byte GCM tag.
const key = Uint8Array.from({ length: 32 }, (_, index) => index);
const combined = Uint8Array.from(Buffer.from(
    'AAECAwQFBgcICQoLPCC7fraWo3zoY62pVVTYiCZraIh8CDwOVwuJpe32kTkjPIyfwLR87FaeTJBTRB7BsuuJnPgYRqPBT5Af',
    'base64',
));
const expected = { message: '你好，scroll 👋', count: 3 };

function packet(): Uint8Array {
    const bytes = new Uint8Array(combined.length + 1);
    bytes.set(combined, 1);
    return bytes;
}

afterEach(() => vi.restoreAllMocks());

describe('Web AES session decryption', () => {
    it('decrypts already decoded message bytes without Base64 roundtrips', async () => {
        const encryption = new AES256Encryption(key);
        expect(await encryption.decrypt([packet()])).toEqual([expected]);
        const encode = vi.spyOn(globalThis, 'btoa');
        const decode = vi.spyOn(globalThis, 'atob');

        expect(await encryption.decrypt([packet(), packet()])).toEqual([expected, expected]);
        expect(encode).not.toHaveBeenCalled();
        expect(decode).not.toHaveBeenCalled();
    });

    it('imports one key per session encryptor for concurrent and later batches', async () => {
        const imported = vi.spyOn(crypto.subtle, 'importKey');
        const encryption = new AES256Encryption(key);

        expect(await encryption.decrypt([packet(), packet(), packet()])).toEqual([expected, expected, expected]);
        expect(await encryption.decrypt([packet()])).toEqual([expected]);
        expect(imported).toHaveBeenCalledTimes(1);
    });

    it('keeps independent keys isolated and preserves nonzero byte-view offsets', async () => {
        const padded = new Uint8Array(combined.length + 17);
        padded.set(packet(), 7);
        const offsetPacket = padded.subarray(7, 7 + combined.length + 1);
        const correct = new AES256Encryption(key);
        const wrong = new AES256Encryption(new Uint8Array(32).fill(255));

        expect(await Promise.all([correct.decrypt([offsetPacket]), wrong.decrypt([offsetPacket])]))
            .toEqual([[expected], [null]]);
    });

    it('rejects altered tags, unsupported versions and truncated packets independently', async () => {
        const altered = packet();
        altered[altered.length - 1] ^= 1;
        const unsupported = packet();
        unsupported[0] = 1;
        const encryption = new AES256Encryption(key);

        expect(await encryption.decrypt([altered, unsupported, new Uint8Array([0, 1, 2]), packet()]))
            .toEqual([null, null, null, expected]);
    });
});
