import { CryptoDigestAlgorithm, digestStringAsync } from 'expo-crypto';
import type { PortableContextArchive } from '@slopus/happy-wire';
import { decodeBase64 } from '@/encryption/base64';
import { decryptBlob } from '@/encryption/blob';
import { sync } from './sync';
import { downloadEncryptedAttachment } from './apiAttachments';
import { captureAttachmentContext } from './attachmentCacheContext';
import { createMediaPlaybackSource } from './createMediaPlaybackSource';
import { resolveMediaAttachmentSource } from './resolveMediaAttachmentSource';
import type { MediaPlaybackSource } from './mediaPlaybackSourceTypes';
import { frozenAttachmentDescriptor, type FrozenAttachmentDescriptor } from './frozenAttachmentDescriptor';

export type { FrozenAttachmentDescriptor } from './frozenAttachmentDescriptor';
/** Narrow capability. Private source keys and locators never enter rendered message props. */
export type FrozenAttachmentReader = {
    list(messageId: string): readonly FrozenAttachmentDescriptor[];
    resolve(attachmentId: string): Promise<MediaPlaybackSource>;
    isCurrent(): boolean;
};
const MAX_MATERIALIZED_BYTES = 64 * 1024 * 1024;
const safeId = /^[a-zA-Z0-9_-]+$/;
function assertLocator(sessionId: string, ref: string): void {
    const prefix = `sessions/${sessionId}/attachments/`;
    if (!safeId.test(sessionId) || !ref.startsWith(prefix)
        || !/^[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)*$/.test(ref.slice(prefix.length))) throw new Error('Invalid inherited attachment locator');
}

/** The verified archive is the sole manifest and source-key authority. */
export function createFrozenAttachmentReader(targetId: string, archive: PortableContextArchive,
    assertCurrent: () => void): FrozenAttachmentReader {
    const byId = new Map(archive.snapshot.items.flatMap(item => (item.attachments ?? []).map(attachment => [attachment.id, attachment] as const)));
    const rows = new Map(archive.snapshot.items.map(item => [`frozen:${archive.snapshot.id}:${item.id}`,
        (item.attachments ?? []).map(attachment => frozenAttachmentDescriptor(item, attachment))]));
    const isCurrent = () => { try { assertCurrent(); return true; } catch { return false; } };
    return {
        isCurrent,
        list: messageId => isCurrent() ? rows.get(messageId) ?? [] : [],
        async resolve(attachmentId) {
            assertCurrent();
            const attachment = byId.get(attachmentId);
            if (!attachment) throw new Error('Attachment is not in the inherited history manifest');
            const credentials = sync.getCredentials();
            if (!credentials) throw new Error('Attachment credentials are unavailable');
            const owner = sync.encryption;
            const context = captureAttachmentContext(credentials, targetId);
            const guard = async () => {
                assertCurrent();
                await context.assertCurrent();
                if (sync.encryption !== owner || sync.getCredentials()?.token !== context.token) throw new Error('Inherited attachment owner changed');
            };
            await guard();
            assertLocator(attachment.sourceSessionId, attachment.ref);
            // Old archives predate explicit storage locators. The deletion
            // preflight retains their bytes under this deterministic target ref.
            const hash = attachment.storage ? undefined : await digestStringAsync(CryptoDigestAlgorithm.SHA256,
                `${attachment.sourceSessionId}\0${attachment.ref}`);
            await guard();
            const locator = attachment.storage ?? { sessionId: targetId, ref: `sessions/${targetId}/attachments/retained-${hash}` };
            if (attachment.storage && locator.sessionId !== targetId) throw new Error('Inherited attachment storage owner mismatch');
            assertLocator(locator.sessionId, locator.ref);
            const load = async (sessionId: string, ref: string): Promise<MediaPlaybackSource> => {
                await guard();
                if (!attachment.encrypted && (attachment.kind === 'audio' || attachment.kind === 'video')) {
                    return resolveMediaAttachmentSource({ sessionId, ref, mimeType: attachment.mimeType
                        ?? (attachment.kind === 'video' ? 'video/mp4' : 'audio/mpeg'), encrypted: false });
                }
                if (attachment.size > MAX_MATERIALIZED_BYTES) throw new Error('Inherited attachment exceeds preview size limit');
                const wireSize = attachment.size + (attachment.encrypted ? 40 : 0);
                const bytes = await downloadEncryptedAttachment(credentials, sessionId, ref, { maxBytes: wireSize, timeoutMs: 120000 });
                await guard();
                if (bytes.byteLength !== wireSize) throw new Error('Inherited attachment size mismatch');
                const key = attachment.encrypted ? decodeBase64(archive.blobKeys[attachment.sourceSessionId] ?? '') : null;
                if (key && key.length !== 32) throw new Error('Inherited attachment key is unavailable');
                const plaintext = key ? decryptBlob(bytes, key) : bytes;
                if (!plaintext || plaintext.byteLength !== attachment.size) throw new Error('Inherited attachment authentication failed');
                return createMediaPlaybackSource(plaintext, attachment.mimeType
                    ?? (attachment.kind === 'image' ? 'image/png' : 'application/octet-stream'), attachment.name);
            };
            let source: MediaPlaybackSource;
            try { source = await load(locator.sessionId, locator.ref); }
            catch (error) {
                await guard();
                // Missing retained copies alone permit one legacy source read.
                // Auth, integrity, offline and lifecycle failures never fall back.
                if (attachment.storage || !(error instanceof Error) || !/^(?:request-download|Attachment download) failed: 404$/.test(error.message)) throw error;
                source = await load(attachment.sourceSessionId, attachment.ref);
            }
            try { await guard(); }
            catch (error) { await source.release?.(); throw error; }
            const stillCurrent = () => isCurrent() && context.isCurrent()
                && sync.encryption === owner && sync.getCredentials()?.token === context.token && source.isCurrent?.() !== false;
            return { ...source, isCurrent: stillCurrent, ...(source.refreshSource ? { refreshSource: async () => {
                await guard();
                const refreshed = await source.refreshSource!();
                try { await guard(); } catch (error) { await refreshed.release?.(); throw error; }
                return { ...refreshed, isCurrent: stillCurrent };
            } } : {}) };
        },
    };
}
