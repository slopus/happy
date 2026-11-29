import { cacheDirectory, copyAsync, deleteAsync, documentDirectory, getInfoAsync, makeDirectoryAsync } from 'expo-file-system/legacy';
import { v4 as uuid } from 'uuid';
import type { AttachmentPreview } from './attachmentTypes';
import type { StagingSnapshot } from './messageStagingQueue';

const KEY = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
function directory(base: string | null, namespace: string, live = false): string {
    if (!base || !namespace || namespace === '.' || namespace === '..' || /[/\\\0]/.test(namespace)) throw new Error('Attachment storage is unavailable');
    return `${base.replace(/\/?$/, '/')}paws-staged-attachments-v1${live ? '-live' : ''}/${encodeURIComponent(namespace)}/`;
}

function durableUri(namespace: string, key: string): string {
    if (!KEY.test(key)) throw new Error('Invalid attachment storage key');
    return directory(documentDirectory, namespace) + key;
}

async function fileSize(uri: string): Promise<number> {
    if (!/^(?:file:\/\/\/|content:\/\/[^/])/.test(uri)) throw new Error('Attachment is not a local file');
    const info = await getInfoAsync(uri);
    if (!info.exists || info.isDirectory || !Number.isSafeInteger(info.size) || info.size < 0) throw new Error('Attachment is unavailable');
    return info.size;
}

/** Own a durable copy, while the caller keeps its current picker/editor URI.
 * Only restoration creates a separate cache lease; per-item GC never owns it. */
export async function persistStagedAttachments(namespace: string, attachments: AttachmentPreview[]): Promise<AttachmentPreview[]> {
    const saved: AttachmentPreview[] = [], created: string[] = [];
    try {
        const target = directory(documentDirectory, namespace);
        for (const attachment of attachments) {
            const size = await fileSize(attachment.uri);
            await makeDirectoryAsync(target, { intermediates: true });
            const stagingKey = uuid(), to = durableUri(namespace, stagingKey);
            created.push(to); // A failed native copy may already have written bytes.
            await copyAsync({ from: attachment.uri, to });
            if (await fileSize(to) !== size) throw new Error('Attachment copy is incomplete');
            saved.push({ ...attachment, size, stagingKey });
        }
        return saved;
    } catch (error) {
        await Promise.all(created.map(uri => deleteAsync(uri, { idempotent: true }).catch(() => {})));
        throw error;
    }
}

/** A cache URI is usable only after recreating it from the owned durable key.
 * Missing keys retain the original draft/context and identify the lost files. */
export async function restoreStagedAttachments(namespace: string, snapshot: StagingSnapshot) {
    const availableBlobUris = new Set<string>();
    const messages = [];
    for (const message of snapshot.messages) {
        const attachments: AttachmentPreview[] = [];
        const expired = new Set((message.expiredAttachmentIds ?? []).filter(id => message.attachments?.some(attachment => attachment.id === id)));
        for (const attachment of message.attachments ?? []) {
            let restored = attachment, liveUri: string | undefined;
            if (attachment.stagingKey) {
                try {
                    const from = durableUri(namespace, attachment.stagingKey), size = await fileSize(from);
                    const target = directory(cacheDirectory, namespace, true);
                    await makeDirectoryAsync(target, { intermediates: true });
                    liveUri = target + uuid();
                    await copyAsync({ from, to: liveUri });
                    if (await fileSize(liveUri) !== size) throw new Error('Attachment copy is incomplete');
                    restored = { ...attachment, uri: liveUri, size };
                    availableBlobUris.add(liveUri); expired.delete(attachment.id);
                } catch {
                    if (liveUri) await deleteAsync(liveUri, { idempotent: true }).catch(() => {});
                    expired.add(attachment.id);
                }
            } else {
                // Old native queue entries own no durable key. Their URI is
                // usable now only after checking the actual provider/file.
                try {
                    restored = { ...attachment, size: await fileSize(attachment.uri) };
                    availableBlobUris.add(attachment.uri); expired.delete(attachment.id);
                } catch { expired.add(attachment.id); }
            }
            attachments.push(restored);
        }
        messages.push({ ...message, ...(message.attachments ? { attachments } : {}),
            attachmentsExpired: expired.size > 0 || undefined,
            expiredAttachmentIds: expired.size ? [...expired] : undefined });
    }
    return { snapshot: { ...snapshot, messages }, availableBlobUris };
}

/** Never delete a picker URI or an editor's restored live cache lease. */
export async function deleteStagedAttachments(namespace: string, attachments: AttachmentPreview[]): Promise<void> {
    for (const attachment of attachments) {
        if (attachment.stagingKey && KEY.test(attachment.stagingKey)) await deleteAsync(durableUri(namespace, attachment.stagingKey), { idempotent: true });
    }
}

export async function clearStagedAttachments(namespaces: string[]): Promise<void> {
    for (const namespace of new Set(namespaces)) {
        const durable = directory(documentDirectory, namespace), live = directory(cacheDirectory, namespace, true);
        await deleteAsync(durable, { idempotent: true });
        await deleteAsync(live, { idempotent: true });
    }
}
