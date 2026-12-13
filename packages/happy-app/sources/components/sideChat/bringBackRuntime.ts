import { useCallback, useSyncExternalStore } from 'react';
import { MMKV, writeDeviceStorage } from '@/persistence/deviceStorage';
import { v4 as uuid } from 'uuid';
import { accountRuntimeCurrent, accountStorageId } from '@/auth/accountRuntime';
import { t } from '@/text';
import {
    createBringBackDraftStore,
    EMPTY_BRING_BACK_SNIPPETS,
    formatBringBackMessage,
    type BringBackSnippet,
} from './bringBackDraft';
import {
    clearBringBackRetiredReceipts,
    confirmBringBackRetiredReceipts,
    readBringBackRetiredReceipts,
    recordBringBackRetiredReceipts,
} from './bringBackReceipts';

const storageById = new Map<string, MMKV>();

function getBringBackStorage(): MMKV {
    const id = accountStorageId() ?? 'default';
    let instance = storageById.get(id);
    if (!instance) {
        instance = id === 'default' ? new MMKV() : new MMKV({ id });
        storageById.set(id, instance);
    }
    return instance;
}

export const bringBackDraftStore = createBringBackDraftStore({
    read: id => getBringBackStorage().getString(`side-chat-bring-back-v1:${id}`),
    write: (id, value) => getBringBackStorage().set(`side-chat-bring-back-v1:${id}`, value),
    writeDurable: (id, value) => writeDeviceStorage(getBringBackStorage(), `side-chat-bring-back-v1:${id}`, value),
    readRetired: readBringBackRetiredReceipts,
    recordRetired: recordBringBackRetiredReceipts,
    confirmRetired: confirmBringBackRetiredReceipts,
    clearRetired: clearBringBackRetiredReceipts,
    newId: uuid,
    isCurrent: accountRuntimeCurrent,
});

export function useBringBackSnippets(sessionId: string): readonly BringBackSnippet[] {
    return useSyncExternalStore(
        bringBackDraftStore.subscribe,
        useCallback(() => bringBackDraftStore.getSnapshot(sessionId), [sessionId]),
        () => EMPTY_BRING_BACK_SNIPPETS,
    );
}

export function prepareBringBackMessage(sessionId: string, text: string) {
    const snapshot = bringBackDraftStore.getSnapshot(sessionId);
    const formatted = formatBringBackMessage(text, snapshot, t('sideChat.bringBackPromptIntro'));
    return {
        text: formatted.text,
        displayText: formatted.displayText,
        snippets: snapshot,
        commit: () => bringBackDraftStore.clearSubmitted(sessionId, snapshot),
        commitDurable: () => bringBackDraftStore.clearSubmittedDurable(sessionId, snapshot),
    };
}

export function restoreBringBackSnippets(sessionId: string, snippets: readonly BringBackSnippet[]) {
    bringBackDraftStore.restore(sessionId, snippets);
}
