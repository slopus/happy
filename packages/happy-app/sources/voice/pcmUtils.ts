export const TARGET_ASR_SAMPLE_RATE = 16000;
export const TARGET_ASR_CHUNK_MS = 200;
export const TARGET_ASR_CHUNK_BYTES = (TARGET_ASR_SAMPLE_RATE * 2 * TARGET_ASR_CHUNK_MS) / 1000; // 6400 bytes

/**
 * Downsamples mono Float32 samples from `inputSampleRate` to 16 kHz signed 16-bit
 * little-endian PCM and computes a normalized [0, 1] RMS level for UI meters.
 */
export function downsampleTo16kPcm16(
    samples: Float32Array,
    inputSampleRate: number,
    targetSampleRate = TARGET_ASR_SAMPLE_RATE,
): { pcm: Uint8Array; level: number } {
    if (samples.length === 0) {
        return { pcm: new Uint8Array(0), level: 0 };
    }

    let sumSquares = 0;
    for (let i = 0; i < samples.length; i += 1) {
        const value = samples[i]!;
        sumSquares += value * value;
    }
    const rms = Math.sqrt(sumSquares / samples.length);
    const level = Math.min(1, rms * 3.5);

    if (!Number.isFinite(inputSampleRate) || inputSampleRate <= 0 || Math.round(inputSampleRate) === targetSampleRate) {
        const buffer = new ArrayBuffer(samples.length * 2);
        const view = new DataView(buffer);
        for (let i = 0; i < samples.length; i += 1) {
            const clamped = Math.max(-1, Math.min(1, samples[i]!));
            const int16 = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
            view.setInt16(i * 2, int16, true);
        }
        return { pcm: new Uint8Array(buffer), level };
    }

    const ratio = inputSampleRate / targetSampleRate;
    const outputLength = Math.max(1, Math.floor(samples.length / ratio));
    const buffer = new ArrayBuffer(outputLength * 2);
    const view = new DataView(buffer);

    for (let outIndex = 0; outIndex < outputLength; outIndex += 1) {
        const start = Math.floor(outIndex * ratio);
        const end = Math.min(samples.length, Math.max(start + 1, Math.floor((outIndex + 1) * ratio)));
        let acc = 0;
        for (let src = start; src < end; src += 1) {
            acc += samples[src]!;
        }
        const averaged = acc / (end - start);
        const clamped = Math.max(-1, Math.min(1, averaged));
        const int16 = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
        view.setInt16(outIndex * 2, int16, true);
    }

    return { pcm: new Uint8Array(buffer), level };
}

export class PcmChunkAccumulator {
    private chunks: Uint8Array[] = [];
    private bufferedBytes = 0;

    constructor(private readonly packetBytes = TARGET_ASR_CHUNK_BYTES) {}

    push(chunk: Uint8Array): Uint8Array[] {
        if (chunk.byteLength === 0) return [];
        this.chunks.push(chunk);
        this.bufferedBytes += chunk.byteLength;

        if (this.bufferedBytes < this.packetBytes) {
            return [];
        }

        const merged = this.mergeAll();
        const ready: Uint8Array[] = [];
        let offset = 0;
        while (offset + this.packetBytes <= merged.byteLength) {
            ready.push(merged.slice(offset, offset + this.packetBytes));
            offset += this.packetBytes;
        }

        if (offset < merged.byteLength) {
            const remainder = merged.slice(offset);
            this.chunks = [remainder];
            this.bufferedBytes = remainder.byteLength;
        } else {
            this.chunks = [];
            this.bufferedBytes = 0;
        }

        return ready;
    }

    flush(): Uint8Array | null {
        if (this.bufferedBytes === 0) return null;
        const merged = this.mergeAll();
        this.chunks = [];
        this.bufferedBytes = 0;
        return merged;
    }

    private mergeAll(): Uint8Array {
        const merged = new Uint8Array(this.bufferedBytes);
        let offset = 0;
        for (const piece of this.chunks) {
            merged.set(piece, offset);
            offset += piece.byteLength;
        }
        return merged;
    }
}

export function uint8ArrayToBase64(bytes: Uint8Array): string {
    if (typeof Buffer !== 'undefined') {
        return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
    }
    let binary = '';
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
        const slice = bytes.subarray(i, i + chunkSize);
        binary += String.fromCharCode(...slice);
    }
    return btoa(binary);
}
