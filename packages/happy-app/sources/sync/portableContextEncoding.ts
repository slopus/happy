export type PortableContextUploadEncoding = { text: string; encoding?: 'gzip-base64' };
export type PortableContextDownloadEncoding = 'gzip-base64';

/** Native runtimes retain the original transport without requiring Web stream APIs. */
export async function encodePortableContextUpload(text: string, _gzipSupported: boolean): Promise<PortableContextUploadEncoding> {
    return { text };
}

export function canDecodePortableContextGzip(): boolean {
    return false;
}

export async function decodePortableContextDownload(
    text: string,
    encoding?: PortableContextDownloadEncoding,
    _maxDecodedBytes?: number,
): Promise<string> {
    if (encoding === undefined) return text;
    throw new Error('portable-context-invalid-inherited-history');
}
