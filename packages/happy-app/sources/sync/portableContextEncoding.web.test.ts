import { describe, expect, it } from 'vitest';
import { gzipSync } from 'node:zlib';
import {
    canDecodePortableContextGzip,
    decodePortableContextDownload,
    encodePortableContextUpload,
} from './portableContextEncoding.web';

describe('portableContextEncoding.web', () => {
    it('round-trips large UTF-8 archives through gzip-base64', async () => {
        expect(canDecodePortableContextGzip()).toBe(true);
        const original = JSON.stringify({ text: '完整历史上下文🙂\n'.repeat(10_000) });
        const encoded = await encodePortableContextUpload(original, true);
        expect(encoded.encoding).toBe('gzip-base64');
        expect(encoded.text.length).toBeLessThan(original.length);
        const decoded = await decodePortableContextDownload(encoded.text, encoded.encoding);
        expect(decoded).toBe(original);
    });

    it('passes through uncompressed downloads when encoding is omitted', async () => {
        expect(await decodePortableContextDownload('{"ok":true}', undefined)).toBe('{"ok":true}');
    });

    it('rejects non-canonical base64, invalid gzip, and invalid UTF-8', async () => {
        const canonical = gzipSync('xx').toString('base64');
        expect(canonical.endsWith('==')).toBe(true);
        await expect(decodePortableContextDownload(canonical.slice(0, -1), 'gzip-base64'))
            .rejects.toThrow('portable-context-invalid-inherited-history');
        await expect(decodePortableContextDownload('not-valid-base64!!!', 'gzip-base64'))
            .rejects.toThrow('portable-context-invalid-inherited-history');
        await expect(decodePortableContextDownload(Buffer.from('not-gzip').toString('base64'), 'gzip-base64'))
            .rejects.toThrow('portable-context-invalid-inherited-history');

        const invalidUtf8 = Buffer.from([0x53, 0x45, 0x43, 0xc3, 0x28]);
        const validGzipInvalidUtf8 = gzipSync(invalidUtf8).toString('base64');
        await expect(decodePortableContextDownload(validGzipInvalidUtf8, 'gzip-base64'))
            .rejects.toThrow('portable-context-invalid-inherited-history');

        // Non-canonical base64 variants: nonzero pad bits, extra padding, internal padding.
        const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
        const nonzeroPad = canonical.slice(0, -3) + alphabet[alphabet.indexOf(canonical.at(-3)!) + 1] + '==';
        await expect(decodePortableContextDownload(nonzeroPad, 'gzip-base64'))
            .rejects.toThrow('portable-context-invalid-inherited-history');
        await expect(decodePortableContextDownload(`${canonical}====`, 'gzip-base64'))
            .rejects.toThrow('portable-context-invalid-inherited-history');
        await expect(decodePortableContextDownload(`${canonical.slice(0, 4)}=${canonical.slice(5)}`, 'gzip-base64'))
            .rejects.toThrow('portable-context-invalid-inherited-history');

        // Streaming decompressed byte limit rejects expanding payloads.
        const oversizedCompressed = gzipSync('A'.repeat(2048)).toString('base64');
        expect(oversizedCompressed.length).toBeLessThan(256);
        await expect(decodePortableContextDownload(oversizedCompressed, 'gzip-base64', 1024))
            .rejects.toThrow('portable-context-invalid-inherited-history');
    });
});
