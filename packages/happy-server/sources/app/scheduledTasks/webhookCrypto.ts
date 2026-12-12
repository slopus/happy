/** Constant-time token, AES-256-GCM at-rest secret encryption, and HMAC-SHA256 webhook signature verification. */
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { ScheduledTaskWebhookSignature } from '@slopus/happy-wire';

const SECRET_ENVELOPE_PREFIX = 'enc:v1:';

function deriveWebhookSecretKey(): Buffer {
    const material = process.env.HANDY_MASTER_SECRET || process.env.HAPPY_MASTER_SECRET;
    if (!material) {
        if (process.env.NODE_ENV === 'production') {
            throw new Error('HANDY_MASTER_SECRET or HAPPY_MASTER_SECRET is required in production to encrypt webhook secrets');
        }
        return createHash('sha256').update('paws:webhook-secret:v1:dev-fallback').digest();
    }
    return createHash('sha256').update(`paws:webhook-secret:v1:${material}`).digest();
}

export function encryptWebhookSecret(plaintext: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', deriveWebhookSecretKey(), iv);
    const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `${SECRET_ENVELOPE_PREFIX}${Buffer.concat([iv, tag, encrypted]).toString('base64')}`;
}

export function decryptWebhookSecret(stored: string): string {
    if (!stored.startsWith(SECRET_ENVELOPE_PREFIX)) {
        // Legacy plaintext fallback for rows written before at-rest encryption.
        return stored;
    }
    const raw = Buffer.from(stored.slice(SECRET_ENVELOPE_PREFIX.length), 'base64');
    if (raw.byteLength < 28) throw new Error('Invalid encrypted webhook secret');
    const iv = raw.subarray(0, 12);
    const tag = raw.subarray(12, 28);
    const ciphertext = raw.subarray(28);
    const decipher = createDecipheriv('aes-256-gcm', deriveWebhookSecretKey(), iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
}

export function sha256Hex(value: string): string {
    return createHash('sha256').update(value).digest('hex');
}

export function sha256HexBytes(value: Uint8Array): string {
    return createHash('sha256').update(value).digest('hex');
}

export function timingSafeStringEquals(a: string, b: string): boolean {
    const left = createHash('sha256').update(a).digest();
    const right = createHash('sha256').update(b).digest();
    return timingSafeEqual(left, right);
}

export function verifyWebhookHmacSignature(input: {
    signature: ScheduledTaskWebhookSignature;
    secret: string;
    headers: Readonly<Record<string, string>>;
    rawBody: Buffer;
}): boolean {
    const received = input.headers[input.signature.header.toLowerCase()];
    if (!received) return false;
    const trimmed = received.trim();
    const prefix = input.signature.prefix;
    if (prefix && !trimmed.toLowerCase().startsWith(prefix.toLowerCase())) return false;
    const candidate = trimmed.slice(prefix.length).trim();
    if (!candidate) return false;
    let decoded: Buffer;
    try {
        if (input.signature.encoding === 'hex') {
            if (!/^[0-9a-fA-F]+$/.test(candidate) || candidate.length % 2 !== 0) return false;
            decoded = Buffer.from(candidate, 'hex');
        } else {
            decoded = Buffer.from(candidate, 'base64');
        }
    } catch {
        return false;
    }
    const expected = createHmac('sha256', input.secret).update(input.rawBody).digest();
    if (decoded.length !== expected.length) return false;
    return timingSafeEqual(decoded, expected);
}
