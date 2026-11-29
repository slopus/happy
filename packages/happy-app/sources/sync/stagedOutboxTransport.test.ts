import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { SessionEncryption } from './encryption/sessionEncryption';
import { EncryptionCache } from './encryption/encryptionCache';
import { StagedOutboxTransportSchema } from './stagedOutboxTransport';
vi.mock('react-native', () => ({ Platform: { OS: 'web' } }));

// Real authenticated encryption below exercises the session wrapper's sealed
// identity contract; it does not invoke or claim native Android crypto I/O.
const encryption = (key: Uint8Array) => new SessionEncryption('target', {
    async encrypt(values) { return values.map(value => {
        const nonce = randomBytes(12), cipher = createCipheriv('aes-256-gcm', key, nonce);
        return Buffer.concat([nonce, cipher.update(JSON.stringify(value)), cipher.final(), cipher.getAuthTag()]);
    }); },
    async decrypt(values) { return values.map(value => { try {
        const data = Buffer.from(value), cipher = createDecipheriv('aes-256-gcm', key, data.subarray(0, 12));
        cipher.setAuthTag(data.subarray(-16));
        return JSON.parse(Buffer.concat([cipher.update(data.subarray(12, -16)), cipher.final()]).toString());
    } catch { return null; } }); },
}, new EncryptionCache());

describe('persisted staged transport identity', () => {
    it('recovers the exact original IDs/bytes/epochs under the original key while rejecting a changed identity', async () => {
        const owner = encryption(new Uint8Array(32).fill(7));
        const transport = { version: 1, sessionId: 'target', messages: [{ localId: 'original-id', content: 'original-ciphertext',
            conversationGuard: { rootSessionId: 'root', rootMetadataVersion: 3, targetMetadataVersion: 5 } }] };
        const sealed = await owner.encryptRaw(transport);
        expect(sealed).not.toContain('original-id');
        expect(StagedOutboxTransportSchema.parse(await owner.createDetached().decryptRaw(sealed))).toEqual(transport);
        expect(await encryption(new Uint8Array(32).fill(8)).decryptRaw(sealed)).toBeNull();
        expect(StagedOutboxTransportSchema.safeParse({ ...transport, messages: [transport.messages[0], transport.messages[0]] }).success).toBe(false);
    });
});
