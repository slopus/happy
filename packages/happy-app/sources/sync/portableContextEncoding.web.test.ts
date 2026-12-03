import { afterEach, describe, expect, it, vi } from 'vitest';
import { gunzipSync } from 'node:zlib';
import { encodePortableContextUpload } from './portableContextEncoding.web';
import { encodePortableContextUpload as encodeNative } from './portableContextEncoding';

afterEach(() => vi.unstubAllGlobals());

describe('portable history compression before encrypted transport', () => {
    it('preserves complete Unicode, tool output and private attachment keys while reducing the actual upload count', async () => {
        const text = JSON.stringify({ history: '完整历史🙂工具原文\n'.repeat(180_000), blobKeys: { source: 'synthetic-private-key' } });
        const result = await encodePortableContextUpload(text, true);
        expect(result.encoding).toBe('gzip-base64');
        expect(gunzipSync(Buffer.from(result.text, 'base64')).toString('utf8')).toBe(text);
        expect(Math.ceil(result.text.length / 48_000)).toBeLessThan(Math.ceil(text.length / 48_000) / 10);
    });

    it('uses the original v1 transport for older workers, small histories and native runtimes', async () => {
        const text = '旧协议🙂'.repeat(20_000);
        expect(await encodePortableContextUpload(text, false)).toEqual({ text });
        expect(await encodePortableContextUpload('short history', true)).toEqual({ text: 'short history' });
        expect(await encodeNative(text, true)).toEqual({ text });
    });

    it('retains a full original archive when browser compression is absent or fails', async () => {
        const text = 'full history'.repeat(10_000);
        vi.stubGlobal('CompressionStream', undefined);
        expect(await encodePortableContextUpload(text, true)).toEqual({ text });
        vi.stubGlobal('CompressionStream', class { constructor() { throw new Error('unavailable'); } });
        expect(await encodePortableContextUpload(text, true)).toEqual({ text });
    });
});
