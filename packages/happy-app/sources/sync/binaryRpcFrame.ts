/**
 * Zero-Base64 binary RPC response framing ("HPB1").
 * Mirrors packages/happy-cli/src/api/rpc/binaryRpcFrame.ts.
 *
 * Plaintext layout after decrypting the NaCl crypto_secretbox payload:
 *   [4 bytes magic "HPB1"][4 bytes uint32 BE headerLen][UTF-8 JSON header][raw payload bytes]
 */

const MAGIC = [0x48, 0x50, 0x42, 0x31] as const; // "HPB1"

export function normalizeBinaryPayload(value: unknown): Uint8Array | null {
    if (value instanceof Uint8Array) {
        return value;
    }
    if (value instanceof ArrayBuffer) {
        return new Uint8Array(value);
    }
    if (ArrayBuffer.isView(value)) {
        return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    }
    return null;
}

export function encodeBinaryRpcFrame(header: Record<string, unknown>, payload: Uint8Array): Uint8Array {
    const headerBytes = new TextEncoder().encode(JSON.stringify(header));
    const frame = new Uint8Array(8 + headerBytes.byteLength + payload.byteLength);
    frame.set(MAGIC, 0);
    new DataView(frame.buffer, frame.byteOffset, frame.byteLength).setUint32(4, headerBytes.byteLength, false);
    frame.set(headerBytes, 8);
    frame.set(payload, 8 + headerBytes.byteLength);
    return frame;
}

export function decodeBinaryRpcFrame<H extends Record<string, unknown> = Record<string, unknown>>(
    frame: Uint8Array,
): (H & { bytes: Uint8Array }) | null {
    if (frame.byteLength < 8) {
        return null;
    }
    for (let i = 0; i < 4; i++) {
        if (frame[i] !== MAGIC[i]) {
            return null;
        }
    }
    const headerLen = new DataView(frame.buffer, frame.byteOffset, frame.byteLength).getUint32(4, false);
    if (8 + headerLen > frame.byteLength) {
        return null;
    }
    try {
        const header = JSON.parse(new TextDecoder().decode(frame.subarray(8, 8 + headerLen)));
        if (!header || typeof header !== 'object' || Array.isArray(header)) {
            return null;
        }
        return {
            ...(header as H),
            bytes: frame.subarray(8 + headerLen),
        };
    } catch {
        return null;
    }
}
