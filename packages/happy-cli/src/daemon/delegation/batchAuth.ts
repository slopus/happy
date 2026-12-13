import { createHmac, timingSafeEqual } from 'node:crypto';
import {
    DelegationBatchRequestSchema,
    type DelegationBatchRequest,
    type DelegationBatchResponse,
} from '@slopus/happy-wire';
import { SESSION_CONTROL_SECRET_ENV } from '@/daemon/scheduledTasks/attestation';

const PAWS_BATCH_AUTH_PREFIX = 'PawsBatch ';
const HEX_SHA256_RE = /^[a-f0-9]{64}$/;

const WORKER_CONTROL_SECRET = typeof process.env[SESSION_CONTROL_SECRET_ENV] === 'string' && HEX_SHA256_RE.test(process.env[SESSION_CONTROL_SECRET_ENV]!)
    ? process.env[SESSION_CONTROL_SECRET_ENV]
    : undefined;
delete process.env[SESSION_CONTROL_SECRET_ENV];

/** Return the RAM-only per-child controlSecret injected by the daemon at spawn time (already scrubbed from process.env). */
export function getDaemonControlSecret(): string | undefined {
    return WORKER_CONTROL_SECRET;
}

export interface DelegationBatchSessionAuth {
    encryptionKey: Uint8Array;
    encryptionVariant: 'legacy' | 'dataKey';
    /** Daemon-RAM-only per-session 32-byte hex secret issued on /session-started; REQUIRED for legacy sessions. */
    controlSecret?: string;
    /** Delegated child sessions are never authorized to drive batch control endpoints. */
    delegated?: boolean;
}

export function delegationBatchControlProof(input: {
    token: string;
    sessionId: string;
    encryptionVariant: 'legacy' | 'dataKey';
    sessionEncryptionKey?: Uint8Array;
    controlSecret?: string;
}): string | undefined {
    let principalMaterial: Buffer;
    if (input.encryptionVariant === 'legacy') {
        // Legacy sessions share the account master secret; NEVER derive a principal proof from it alone.
        // Require the daemon-issued per-session RAM controlSecret so no sibling/child session can spoof parentSessionId.
        if (!input.controlSecret || !HEX_SHA256_RE.test(input.controlSecret)) {
            return undefined;
        }
        principalMaterial = Buffer.from(input.controlSecret, 'hex');
    } else {
        // dataKey sessions each generate a unique 32-byte random session encryptionKey.
        if (!input.sessionEncryptionKey || input.sessionEncryptionKey.length === 0) {
            return undefined;
        }
        principalMaterial = Buffer.from(input.sessionEncryptionKey);
    }

    return createHmac(
        'sha256',
        Buffer.concat([
            Buffer.from(input.token, 'utf8'),
            Buffer.from([0]),
            Buffer.from(input.encryptionVariant, 'utf8'),
            Buffer.from([0]),
            principalMaterial,
        ]),
    )
        .update(`paws-delegation-batch-v2:${input.sessionId}`)
        .digest('hex');
}

export function createDelegationBatchControlHandler(options: {
    token: string;
    resolveSessionAuth: (parentSessionId: string) => DelegationBatchSessionAuth | null;
    handle: (request: DelegationBatchRequest) => Promise<DelegationBatchResponse>;
}) {
    return async (
        authorization: string | undefined,
        body: unknown,
    ): Promise<{ status: number; result: DelegationBatchResponse }> => {
        if (!authorization || !authorization.startsWith(PAWS_BATCH_AUTH_PREFIX)) {
            return {
                status: 401,
                result: { success: false, error: 'Delegation batch authentication failed' },
            };
        }
        const providedHex = authorization.slice(PAWS_BATCH_AUTH_PREFIX.length);
        if (!HEX_SHA256_RE.test(providedHex)) {
            return {
                status: 401,
                result: { success: false, error: 'Delegation batch authentication failed' },
            };
        }

        const parsed = DelegationBatchRequestSchema.safeParse(body);
        if (!parsed.success) {
            return {
                status: 400,
                result: { success: false, error: 'Invalid delegation batch request' },
            };
        }

        const sessionAuth = options.resolveSessionAuth(parsed.data.parentSessionId);
        if (!sessionAuth || sessionAuth.delegated) {
            return {
                status: 401,
                result: {
                    success: false,
                    error: 'Delegation batch caller session is not authorized on this daemon',
                    ...('batchId' in parsed.data ? { batchId: parsed.data.batchId } : {}),
                },
            };
        }

        const expectedProof = delegationBatchControlProof({
            token: options.token,
            sessionId: parsed.data.parentSessionId,
            encryptionVariant: sessionAuth.encryptionVariant,
            sessionEncryptionKey: sessionAuth.encryptionKey,
            controlSecret: sessionAuth.controlSecret,
        });
        if (!expectedProof) {
            return {
                status: 401,
                result: {
                    success: false,
                    error: sessionAuth.encryptionVariant === 'legacy'
                        ? 'Legacy session requires a daemon-spawned or reconnected session under the current daemon (or dataKey encryption) to authorize delegation batches'
                        : 'Delegation batch session principal secret is unavailable',
                    ...('batchId' in parsed.data ? { batchId: parsed.data.batchId } : {}),
                },
            };
        }

        const expected = Buffer.from(PAWS_BATCH_AUTH_PREFIX + expectedProof);
        const measured = Buffer.from(authorization);
        if (measured.length !== expected.length || !timingSafeEqual(measured, expected)) {
            return {
                status: 401,
                result: {
                    success: false,
                    error: 'Delegation batch authentication failed',
                    ...('batchId' in parsed.data ? { batchId: parsed.data.batchId } : {}),
                },
            };
        }

        return { status: 200, result: await options.handle(parsed.data) };
    };
}
