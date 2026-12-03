import type { ToolPayloadBlobRef } from '@slopus/happy-wire';
import * as Crypto from 'expo-crypto';
import { decryptBlob } from '@/encryption/blob';
import { encodeHex } from '@/encryption/hex';
import { downloadEncryptedAttachment } from './apiAttachments';
import { captureAttachmentContext } from './attachmentCacheContext';
import { waitForAttachmentTransfer } from './attachmentTransfer';
import { sync } from './sync';

/** Detail-view lifetime only: full plaintext never enters the transcript/store cache. */
export async function loadToolPayload(sessionId: string, payload: ToolPayloadBlobRef, signal?: AbortSignal): Promise<unknown> {
    const checkCancelled = () => {
        if (signal?.aborted) { const error = new Error('Tool content request cancelled'); error.name = 'AbortError'; throw error; }
    };
    checkCancelled();
    const prefix = `sessions/${sessionId}/attachments/`;
    if (payload.version !== 1 || payload.encoding !== 'json' || !payload.ref.startsWith(prefix)
        || /(?:^|\/)\.\.?(?:\/|$)|[?#\\]/.test(payload.ref)
        || !Number.isSafeInteger(payload.byteLength) || payload.byteLength <= 0 || payload.byteLength > 50 * 1024 * 1024
        || !/^[a-f0-9]{64}$/.test(payload.sha256)) throw new Error('Invalid tool content reference');
    const credentials = sync.getCredentials();
    const encryption = sync.encryption;
    const key = encryption.getSessionBlobKey(sessionId);
    if (!credentials || !key || key.length !== 32) throw new Error('Tool content credentials are unavailable');
    const context = captureAttachmentContext(credentials, sessionId);
    const assertCurrent = async () => {
        checkCancelled();
        await context.assertCurrent();
        checkCancelled();
        if (!context.isCurrent()) throw new Error('Tool content request expired');
        if (sync.getCredentials()?.token !== credentials.token || sync.encryption !== encryption
            || encryption.getSessionBlobKey(sessionId) !== key) throw new Error('Tool content request expired');
    };
    await assertCurrent();
    const encrypted = await waitForAttachmentTransfer(downloadEncryptedAttachment(credentials, sessionId, payload.ref, { timeoutMs: 60_000, maxBytes: payload.byteLength + 40 }), signal);
    await assertCurrent();
    // The existing blob format is a 24-byte nonce and a 16-byte authentication tag.
    if (encrypted.byteLength > payload.byteLength + 40) throw new Error('Tool content size mismatch');
    const bytes = decryptBlob(encrypted, key);
    if (!bytes) throw new Error('Tool content decryption failed');
    if (bytes.byteLength !== payload.byteLength) throw new Error('Tool content size mismatch');
    const digest = await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256, new Uint8Array(bytes));
    await assertCurrent();
    if (encodeHex(new Uint8Array(digest)).toLowerCase() !== payload.sha256) throw new Error('Tool content digest mismatch');
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
}
