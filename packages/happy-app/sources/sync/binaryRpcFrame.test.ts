import { beforeAll, describe, expect, it, vi } from 'vitest';
import sodium from 'libsodium-wrappers';

vi.mock('@/encryption/aes', () => import('./encryption/../../encryption/aes.web'));
vi.mock('@/encryption/libsodium', () => ({}));
vi.mock('@/encryption/libsodium.lib', async () => {
    const mod = await import('libsodium-wrappers');
    const s = mod.default ?? mod;
    await s.ready;
    return { default: s };
});

import { AES256Encryption, SecretBoxEncryption } from './encryption/encryptor';
import { decodeBinaryRpcFrame, encodeBinaryRpcFrame, normalizeBinaryPayload } from './binaryRpcFrame';

beforeAll(async () => {
    await sodium.ready;
});

describe('binaryRpcFrame & zero-Base64 secretbox decryption', () => {
    it('encodes and decodes HPB1 binary frames across ArrayBuffer, Uint8Array, and offset views', () => {
        const payload = Uint8Array.from([0, 1, 2, 127, 128, 255]);
        const frame = encodeBinaryRpcFrame({ success: true, offset: 0, totalSize: 6, revision: 'r1' }, payload);

        const decoded = decodeBinaryRpcFrame<{ success: boolean; offset: number; totalSize: number; revision: string }>(frame);
        expect(decoded).not.toBeNull();
        expect(decoded!.success).toBe(true);
        expect(decoded!.offset).toBe(0);
        expect(decoded!.totalSize).toBe(6);
        expect(decoded!.revision).toBe('r1');
        expect(decoded!.bytes).toEqual(payload);

        // Normalize ArrayBuffer and offset DataView
        expect(normalizeBinaryPayload(frame.buffer)).toEqual(frame);
        const padded = new Uint8Array(frame.length + 10);
        padded.set(frame, 4);
        const sliceView = new DataView(padded.buffer, 4, frame.length);
        expect(normalizeBinaryPayload(sliceView)).toEqual(frame);
        expect(normalizeBinaryPayload('not-binary')).toBeNull();
        expect(decodeBinaryRpcFrame(new Uint8Array([1, 2, 3, 4]))).toBeNull();
    });

    it('decrypts CLI-compatible crypto_secretbox binary frames on both AES256Encryption and SecretBoxEncryption', async () => {
        const key = Uint8Array.from({ length: 32 }, (_, i) => (i * 11 + 5) & 0xff);
        const payload = new Uint8Array(1024);
        for (let i = 0; i < payload.length; i++) payload[i] = i & 0xff;
        const frame = encodeBinaryRpcFrame({ success: true, offset: 0, totalSize: payload.length, revision: 'rev-1' }, payload);

        const nonce = sodium.randombytes_buf(sodium.crypto_secretbox_NONCEBYTES);
        const box = sodium.crypto_secretbox_easy(frame, nonce, key);
        const bundle = new Uint8Array(nonce.length + box.length);
        bundle.set(nonce, 0);
        bundle.set(box, nonce.length);

        const aesEnc = new AES256Encryption(key);
        const sbEnc = new SecretBoxEncryption(key);
        const wrongKeyEnc = new AES256Encryption(new Uint8Array(32).fill(9));

        const aesPlain = await aesEnc.decryptBytes(bundle);
        const sbPlain = await sbEnc.decryptBytes(bundle);
        expect(aesPlain).not.toBeNull();
        expect(sbPlain).not.toBeNull();
        expect(decodeBinaryRpcFrame(aesPlain!)?.bytes).toEqual(payload);
        expect(decodeBinaryRpcFrame(sbPlain!)?.bytes).toEqual(payload);
        expect(await wrongKeyEnc.decryptBytes(bundle)).toBeNull();
    });
});
