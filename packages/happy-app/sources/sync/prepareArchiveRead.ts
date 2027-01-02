import type { PortableArchiveRead, PortableContextDescriptor } from '@slopus/happy-wire';
import { assertAccountRuntime, getRuntimeAccountSelection } from '@/auth/accountRuntime';
import { decodeBase64, encodeBase64 } from '@/encryption/base64';
import { deriveKey } from '@/encryption/deriveKey';
import { fetchSessionSnapshot } from './apiSessions';
import { isRetiredSession } from './retiredSessions';
import { storage } from './storage';
import { MetadataSchema } from './storageTypes';
import { sync } from './sync';

/** Reopen a committed archive after the daemon has forgotten the session.
 * Verify ownership with the very same data key used for derivation. Only the
 * archive subkey may go back to that machine over its encrypted RPC. */
export async function prepareArchiveRead(
    machineId: string, sessionId: string, expected: PortableContextDescriptor,
    scope: string, assertCurrent: () => void,
): Promise<PortableArchiveRead> {
    const unavailable = () => new Error('portable-context-inherited-history-unavailable');
    const account = getRuntimeAccountSelection(), owner = sync.encryption;
    const check = () => {
        assertAccountRuntime();
        assertCurrent();
        if (sync.encryption !== owner || getRuntimeAccountSelection() !== account) throw unavailable();
    };
    check();
    if (scope.length > 2048 || !/^https?:\/\/[^/?#@\s]+\/?$/.test(scope)) throw unavailable();
    const row = await fetchSessionSnapshot(sync.getCredentials(), sessionId);
    check();
    if (!row?.dataEncryptionKey || row.id !== sessionId) throw unavailable();
    const key = await owner.decryptEncryptionKey(row.dataEncryptionKey);
    check();
    if (key?.length !== 32) throw unavailable();
    const reader = await owner.openEncryption(key);
    const [raw] = await reader.decrypt([decodeBase64(row.metadata)]);
    check();
    const parsed = MetadataSchema.safeParse(raw);
    const metadata = parsed.data;
    if (!metadata?.path || metadata.machineId !== machineId || metadata.application || isRetiredSession({ metadata })
        || metadata.conversationDeletePlan || metadata.portableContextBoundary
        || metadata.continuationOfSessionId !== expected.sourceSessionId
        || JSON.stringify(metadata.portableContext) !== JSON.stringify(expected)) throw unavailable();
    const storageKey = await deriveKey(key, 'Happy Portable Context', ['storage', scope, sessionId]);
    check();
    if (storage.getState().sessions[sessionId]?.metadataVersion !== row.metadataVersion) throw unavailable();
    return { storageKey: encodeBase64(storageKey), metadataVersion: row.metadataVersion,
        snapshotId: expected.id, sha256: expected.sha256 };
}
