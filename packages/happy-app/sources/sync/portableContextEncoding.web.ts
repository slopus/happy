import { encodeBase64 } from '@/encryption/base64';
import type { PortableContextUploadEncoding } from './portableContextEncoding';

/** Compress before encrypted RPC, only after the receiving worker advertises support. */
export async function encodePortableContextUpload(text: string, gzipSupported: boolean): Promise<PortableContextUploadEncoding> {
    if (!gzipSupported || text.length < 48_000 || typeof CompressionStream === 'undefined') return { text };
    try {
        const input = new Blob([text]);
        const stream = input.stream().pipeThrough(new CompressionStream('gzip'));
        const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
        const encoded = encodeBase64(bytes);
        // Small or incompressible archives retain the v1 representation.
        return encoded.length < text.length ? { text: encoded, encoding: 'gzip-base64' } : { text };
    } catch {
        // Compression is optional. Full-history integrity and delivery remain mandatory.
        return { text };
    }
}
