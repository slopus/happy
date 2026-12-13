/**
 * Zero-Base64 binary RPC response framing ("HPB1").
 *
 * Plaintext wire layout before symmetric encryption (NaCl crypto_secretbox):
 *   [4 bytes magic "HPB1"][4 bytes uint32 BE headerLen][UTF-8 JSON header][raw payload bytes]
 *
 * Kept strictly opt-in via a branded return wrapper so ordinary JSON RPC handlers
 * remain completely unchanged and legacy clients keep receiving encrypted strings.
 */

const MAGIC = new Uint8Array([0x48, 0x50, 0x42, 0x31]); // "HPB1"

export const BINARY_RPC_RESPONSE_SYMBOL = Symbol.for('happy.rpc.binaryResponse');

export interface BinaryRpcResponse {
    readonly [BINARY_RPC_RESPONSE_SYMBOL]: Uint8Array;
}

export function createBinaryRpcResponse(frame: Uint8Array): BinaryRpcResponse {
    return { [BINARY_RPC_RESPONSE_SYMBOL]: frame };
}

export function isBinaryRpcResponse(value: unknown): value is BinaryRpcResponse {
    return (
        typeof value === 'object'
        && value !== null
        && BINARY_RPC_RESPONSE_SYMBOL in value
        && (value as Record<symbol, unknown>)[BINARY_RPC_RESPONSE_SYMBOL] instanceof Uint8Array
    );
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
