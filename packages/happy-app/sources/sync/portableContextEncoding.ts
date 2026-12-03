export type PortableContextUploadEncoding = { text: string; encoding?: 'gzip-base64' };

/** Native runtimes retain the original transport without requiring Web stream APIs. */
export async function encodePortableContextUpload(text: string, _gzipSupported: boolean): Promise<PortableContextUploadEncoding> {
    return { text };
}
