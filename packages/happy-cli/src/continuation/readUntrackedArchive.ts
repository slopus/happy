import axios from 'axios';
import type { PortableArchiveRead } from '@slopus/happy-wire';
import { PortableContextStore, type PortableContextExportEncoding } from './portableContextStore';

/** The daemon's resume cache expires independently of committed archives.
 * The authenticated client checks the encrypted metadata and derives only
 * the storage key. Never restore a worker, cache keys, or grant write access. */
export async function readUntrackedArchive(
    config: { serverUrl: string; directory: string; token: string },
    request: { sourceSessionId: string; archiveRead?: PortableArchiveRead; textOffset?: number; acceptEncoding?: PortableContextExportEncoding },
) {
    const { sourceSessionId: sessionId, archiveRead } = request;
    const unavailable = { success: false as const, error: 'The frozen conversation archive is not retained by this machine.' };
    if (!/^[a-zA-Z0-9_-]{1,256}$/.test(sessionId)) return unavailable;
    if (!archiveRead) {
        // The storage namespace is the daemon's original server URL, which
        // may differ from the App's endpoint. Never forward URL credentials.
        const url = new URL(config.serverUrl);
        if ((url.protocol !== 'https:' && url.protocol !== 'http:')
            || (config.serverUrl !== url.origin && config.serverUrl !== url.origin + '/')) return unavailable;
        return { ...unavailable, archiveStorageScope: config.serverUrl };
    }
    const key = Buffer.from(archiveRead.storageKey, 'base64');
    if (key.length !== 32) return unavailable;
    const isCurrent = async () => {
        const { data } = await axios.get(`${config.serverUrl}/v2/sessions/${sessionId}`, {
            headers: { Authorization: `Bearer ${config.token}` }, timeout: 10_000,
        });
        return data?.session?.id === sessionId && !!data.session.dataEncryptionKey
            && data.session.metadataVersion === archiveRead.metadataVersion;
    };
    let store: PortableContextStore | undefined;
    try {
        if (!await isCurrent()) return unavailable;
        store = new PortableContextStore({ ...config, sessionId, readOnlyStorageKey: key, descriptor: () => undefined });
        await store.initialize();
        const descriptor = store.getPublishedDescriptor();
        if (!descriptor || descriptor.id !== archiveRead.snapshotId || descriptor.sha256 !== archiveRead.sha256) return unavailable;
        const page = await store.exportPage({ textOffset: request.textOffset, acceptEncoding: request.acceptEncoding });
        if (!await isCurrent()) return unavailable;
        return { success: true as const, ...page };
    } catch {
        return unavailable;
    } finally {
        key.fill(0);
        await store?.dispose();
    }
}
