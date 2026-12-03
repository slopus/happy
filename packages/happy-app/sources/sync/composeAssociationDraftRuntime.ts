import * as React from 'react';
import { MMKV } from '@/persistence/deviceStorage';
import { accountRuntimeCurrent, accountStorageId } from '@/auth/accountRuntime';
import type { PendingSessionAssociations } from '@/components/associations/types';
import { getFirstSubmissionScope, subscribeFirstSubmissionScope } from './firstSubmissionScope';
import { composeAssociationDraftKey, createComposeAssociationDraftStore, emptyAssociationDraft } from './composeAssociationDraft';

const disk = new MMKV({ id: accountStorageId('compose-association-draft') });
const stores = new Map<string, ReturnType<typeof createComposeAssociationDraftStore>>();
const getAccountScope = () => getFirstSubmissionScope()?.key ?? null;
function scopedDraft(machineId: string | null | undefined, path: string | null | undefined) {
    const account = getAccountScope();
    const key = account && machineId && path ? composeAssociationDraftKey({ account, machineId, path }) : null;
    if (!key) return null;
    let store = stores.get(key);
    if (!store) {
        store = createComposeAssociationDraftStore({
            read: () => disk.getString(key), save: value => disk.set(key, value),
            current: () => accountRuntimeCurrent() && getAccountScope() === account,
        });
        stores.set(key, store);
    }
    return { key, store };
}

const noopSubscribe = () => () => {};
const getEmptySnapshot = () => emptyAssociationDraft;
export function useComposeAssociationDraft(machineId: string | null | undefined, path: string | null | undefined) {
    const account = React.useSyncExternalStore(subscribeFirstSubmissionScope, getAccountScope, getAccountScope);
    const draft = React.useMemo(() => scopedDraft(machineId, path), [account, machineId, path]);
    const snapshot = React.useSyncExternalStore(draft?.store.subscribe ?? noopSubscribe,
        draft?.store.getSnapshot ?? getEmptySnapshot, draft?.store.getSnapshot ?? getEmptySnapshot);
    const activeKey = React.useRef(draft?.key);
    activeKey.current = draft?.key;
    const onChange = React.useCallback((value: PendingSessionAssociations) => {
        if (!draft || activeKey.current !== draft.key) throw new Error('The new-session target changed.');
        if (!draft.store.set(value)) throw new Error('The account changed.');
    }, [draft]);
    return { snapshot, onChange, ownerKey: draft?.key };
}

/** Read at the send click, using the live machine/worktree selection. */
export function captureComposeAssociationDraft(machineId: string, path: string) {
    const draft = scopedDraft(machineId, path);
    if (!draft) return null;
    const snapshot = draft.store.getSnapshot();
    return { associations: snapshot.associations, accepted: () => draft.store.clearAccepted(snapshot) };
}

export function clearComposeAssociationDrafts() {
    disk.clearAll();
    stores.forEach(store => store.clearMemory());
}
