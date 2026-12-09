import { decodeBase64, encodeBase64 } from '@/encryption/base64';
import type { PortableContextDownloadEncoding, PortableContextUploadEncoding } from './portableContextEncoding';

const MAX_DECODED_ARCHIVE_BYTES = 256 * 1024 * 1024;
const MAX_ENCODED_ARCHIVE_CHARS = Math.ceil((MAX_DECODED_ARCHIVE_BYTES * 4) / 3) + 1024;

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

export function canDecodePortableContextGzip(): boolean {
    return typeof DecompressionStream !== 'undefined';
}

export async function decodePortableContextDownload(
    text: string,
    encoding?: PortableContextDownloadEncoding,
    maxDecodedBytes = MAX_DECODED_ARCHIVE_BYTES,
): Promise<string> {
    if (encoding === undefined) return text;
    if (encoding !== 'gzip-base64' || typeof DecompressionStream === 'undefined') {
        throw new Error('portable-context-invalid-inherited-history');
    }
    const maxEncodedChars = Math.min(MAX_ENCODED_ARCHIVE_CHARS, Math.ceil((maxDecodedBytes * 4) / 3) + 1024);
    if (text.length === 0 || text.length > maxEncodedChars || text.length % 4 !== 0 || /[^A-Za-z0-9+/=]/.test(text)) {
        throw new Error('portable-context-invalid-inherited-history');
    }
    try {
        const compressed = decodeBase64(text);
        if (encodeBase64(compressed) !== text) {
            throw new Error('portable-context-invalid-inherited-history');
        }
        const stream = new Blob([new Uint8Array(compressed)]).stream().pipeThrough(new DecompressionStream('gzip'));
        const reader = stream.getReader();
        const parts: Uint8Array[] = [];
        let total = 0;
        try {
            for (;;) {
                const { done, value } = await reader.read();
                if (done) break;
                total += value.byteLength;
                if (total > maxDecodedBytes) {
                    await reader.cancel().catch(() => {});
                    throw new Error('portable-context-invalid-inherited-history');
                }
                parts.push(value);
            }
        } finally {
            reader.releaseLock();
        }
        const output = new Uint8Array(total);
        let offset = 0;
        for (const part of parts) {
            output.set(part, offset);
            offset += part.byteLength;
        }
        return new TextDecoder('utf-8', { fatal: true }).decode(output);
    } catch {
        throw new Error('portable-context-invalid-inherited-history');
    }
}
