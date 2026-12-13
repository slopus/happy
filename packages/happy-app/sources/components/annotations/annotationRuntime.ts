import { useSyncExternalStore, useCallback } from 'react';
import { MMKV, writeDeviceStorageBatch } from '@/persistence/deviceStorage';
import { v4 as uuid } from 'uuid';
import { accountStorageId, accountRuntimeCurrent } from '@/auth/accountRuntime';
import { createAnnotationDraftStore, EMPTY_ANNOTATIONS } from './annotationDraft';

const ANNOTATION_KEY_PREFIX = 'message-annotation-v1:';

// Reuse the account's primary persistence namespace: logout clears these drafts
// together with the existing session drafts via clearPersistence().
const storageId = accountStorageId();
const storage = storageId ? new MMKV({ id: storageId }) : new MMKV();
export const annotationDraftStore = createAnnotationDraftStore({
    read: id => storage.getString(`${ANNOTATION_KEY_PREFIX}${id}`),
    write: (id, value) => storage.set(`${ANNOTATION_KEY_PREFIX}${id}`, value),
    writeBatch: (entries, options) => writeDeviceStorageBatch(
        storage,
        entries.map(entry => ({ key: `${ANNOTATION_KEY_PREFIX}${entry.sessionId}`, value: entry.value })),
        options,
    ),
    newId: uuid,
    isCurrent: accountRuntimeCurrent,
});
export function listAnnotationStorageSessionIds(prefix: string): string[] {
    if (!accountRuntimeCurrent()) return [];
    const fullPrefix = `${ANNOTATION_KEY_PREFIX}${prefix}`;
    try {
        return storage.getAllKeys()
            .filter(key => key.startsWith(fullPrefix))
            .map(key => key.slice(ANNOTATION_KEY_PREFIX.length));
    } catch {
        return [];
    }
}
export function useMessageAnnotations(sessionId: string) {
    return useSyncExternalStore(annotationDraftStore.subscribe,
        useCallback(() => annotationDraftStore.getSnapshot(sessionId), [sessionId]), () => EMPTY_ANNOTATIONS);
}
