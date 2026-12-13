type Chunk = {
    success: boolean;
    bytes?: Uint8Array;
    content?: string;
    offset?: number;
    totalSize?: number;
    revision?: string;
    error?: string;
};

export interface ReadChunkedBytesOptions {
    signal?: AbortSignal;
    maxBytes?: number;
}

const DEFAULT_CHUNK_SIZE = 256 * 1024;
const DEFAULT_MAX_BYTES = 10 * 1024 * 1024;

/** Fetch consecutive byte ranges (zero-Base64 binary or legacy Base64), never retry or query business state. */
export async function readChunkedBytes(
    read: (offset: number, length: number, revision?: string) => Promise<Chunk>,
    signalOrOptions?: AbortSignal | ReadChunkedBytesOptions,
): Promise<Uint8Array> {
    const signal = signalOrOptions && 'aborted' in signalOrOptions
        ? signalOrOptions
        : signalOrOptions?.signal;
    const limit = signalOrOptions && !('aborted' in signalOrOptions) && signalOrOptions.maxBytes !== undefined
        ? signalOrOptions.maxBytes
        : DEFAULT_MAX_BYTES;
    const chunkSize = DEFAULT_CHUNK_SIZE;
    let output: Uint8Array | undefined;
    let offset = 0;
    let revision: string | undefined;

    do {
        if (signal?.aborted) throw new Error('Read aborted');
        const chunk = await read(offset, chunkSize, revision);
        if (signal?.aborted) throw new Error('Read aborted');
        if (!chunk.success) {
            throw new Error(chunk.error || 'Invalid media range');
        }
        if (
            chunk.offset !== offset
            || !Number.isSafeInteger(chunk.totalSize)
            || chunk.totalSize! < 0
            || typeof chunk.revision !== 'string'
            || !chunk.revision
        ) {
            throw new Error('Invalid media range');
        }
        if (chunk.totalSize! > limit) {
            throw new Error('File exceeds size limit');
        }
        if (!output) {
            output = new Uint8Array(chunk.totalSize!);
            revision = chunk.revision;
        }
        if (chunk.totalSize !== output.length || chunk.revision !== revision) {
            throw new Error('File changed during read');
        }
        const expected = Math.min(chunkSize, output.length - offset);
        if (chunk.bytes instanceof Uint8Array) {
            if (chunk.bytes.byteLength !== expected) {
                throw new Error('Incomplete media range');
            }
            output.set(chunk.bytes, offset);
            offset += chunk.bytes.byteLength;
        } else if (typeof chunk.content === 'string') {
            if (chunk.content.length > Math.ceil(chunkSize / 3) * 4 + 4) {
                throw new Error('Invalid media range');
            }
            const binary = atob(chunk.content);
            if (binary.length !== expected) {
                throw new Error('Incomplete media range');
            }
            for (let index = 0; index < binary.length; index++) {
                output[offset + index] = binary.charCodeAt(index);
            }
            offset += binary.length;
        } else {
            throw new Error('Invalid media range');
        }
    } while (offset < output.length);

    return output;
}
