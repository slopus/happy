import {
    MMKV,
    flushDeviceStorageKey,
    flushDeviceStorageWrites,
    writeDeviceStorageKey,
} from '@/persistence/deviceStorage';
import { accountRuntimeCurrent, accountStorageId } from '@/auth/accountRuntime';
import {
    doesSideChatReceiptMatchText,
    hashSideChatSubmittedText,
    isPersistedSideChatDraft,
    isPersistedUtilityTab,
    isSideChatFirstTurnReceipt,
    parsePersistedSideChatLayoutSnapshot,
    type PersistedSideChatDraft,
    type PersistedSideChatLayoutSnapshot,
    type PersistedUtilityTab,
    type SideChatFirstTurnReceipt,
} from './sideChatDraftPersistence.shared';

export type {
    PersistedSideChatDraft,
    PersistedSideChatLayoutSnapshot,
    PersistedUtilityTab,
    SideChatFirstTurnReceipt,
};
export {
    doesSideChatReceiptMatchText,
    hashSideChatSubmittedText,
    isPersistedSideChatDraft,
    isPersistedUtilityTab,
    isSideChatFirstTurnReceipt,
    parsePersistedSideChatLayoutSnapshot,
};

const KEY_PREFIX = 'side-chat-drafts-v1:';
const LAYOUT_KEY_PREFIX = 'side-chat-layout-v1:';
const LEGACY_FIRST_TURN_RECEIPTS_KEY = 'side-chat-first-turn-receipts-v1';
const FIRST_TURN_RECEIPT_KEY_PREFIX = 'side-chat-first-turn-receipt-v2:';
const storageById = new Map<string, MMKV>();

function getDraftStorage(): MMKV {
    const storageId = accountStorageId() ?? 'default';
    let instance = storageById.get(storageId);
    if (!instance) {
        instance = storageId === 'default' ? new MMKV() : new MMKV({ id: storageId });
        storageById.set(storageId, instance);
    }
    return instance;
}

export function loadPersistedSideChatDrafts(parentRootId: string): PersistedSideChatDraft[] {
    if (!accountRuntimeCurrent() || !parentRootId) return [];
    try {
        const raw = getDraftStorage().getString(`${KEY_PREFIX}${parentRootId}`);
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return [];
        return parsed.filter(isPersistedSideChatDraft);
    } catch {
        return [];
    }
}

export function savePersistedSideChatDrafts(parentRootId: string, drafts: readonly PersistedSideChatDraft[]): void {
    if (!accountRuntimeCurrent() || !parentRootId) return;
    try {
        const store = getDraftStorage();
        if (drafts.length === 0) {
            store.delete(`${KEY_PREFIX}${parentRootId}`);
        } else {
            store.set(`${KEY_PREFIX}${parentRootId}`, JSON.stringify(drafts));
        }
    } catch {
        // Best-effort draft autosave; network side effects must call flushPersistedSideChatDrafts.
    }
}

/**
 * Awaits IndexedDB durability for the exact parent's launch-draft record before
 * launching network side effects so unrelated keys in other tabs can never break
 * an independent launch (V2R1-P1-8, V2R2-P1-1).
 */
export async function flushPersistedSideChatDrafts(parentRootId?: string): Promise<void> {
    if (!accountRuntimeCurrent()) throw new Error('Account runtime unavailable');
    const store = getDraftStorage();
    if (parentRootId) {
        await flushDeviceStorageKey(store, `${KEY_PREFIX}${parentRootId}`);
        return;
    }
    await flushDeviceStorageWrites(store);
}

function readLegacyFirstTurnReceipts(store: MMKV): string[] {
    try {
        const raw = store.getString(LEGACY_FIRST_TURN_RECEIPTS_KEY);
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string' && id.length > 0) : [];
    } catch {
        return [];
    }
}

/** Reads the immutable per-submission first-turn receipt if present (V2R2-P1-1, V2R2-P1-2). */
export function getSideChatFirstTurnReceipt(submissionId: string): SideChatFirstTurnReceipt | null {
    if (!accountRuntimeCurrent() || !submissionId) return null;
    try {
        const raw = getDraftStorage().getString(`${FIRST_TURN_RECEIPT_KEY_PREFIX}${submissionId}`);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        return isSideChatFirstTurnReceipt(parsed) ? parsed : null;
    } catch {
        return null;
    }
}

/** Checks whether a specific deterministic first-turn submission ID has a durable acceptance receipt (V2R1-P1-9, V2R2-P1-1). */
export function hasSideChatFirstTurnReceipt(submissionId: string): boolean {
    if (!accountRuntimeCurrent() || !submissionId) return false;
    try {
        const store = getDraftStorage();
        if (store.getString(`${FIRST_TURN_RECEIPT_KEY_PREFIX}${submissionId}`)) return true;
        return readLegacyFirstTurnReceipts(store).includes(submissionId);
    } catch {
        return false;
    }
}

/**
 * Durably persists a minimal, digest-only per-submission receipt key so concurrent tabs
 * never conflict on a shared array and no raw prompt text is retained long-term (V2R2-P1-1, V2R3-P2-7).
 */
export async function recordSideChatFirstTurnReceipt(
    receiptOrSubmissionId: SideChatFirstTurnReceipt | string,
): Promise<void> {
    if (!accountRuntimeCurrent()) throw new Error('Account runtime unavailable');
    const receipt: SideChatFirstTurnReceipt = typeof receiptOrSubmissionId === 'string'
        ? {
            version: 2,
            submissionId: receiptOrSubmissionId,
            targetSessionId: 'unknown',
            submittedTextDigest: hashSideChatSubmittedText(''),
            submittedAnnotations: [],
            acceptedAt: Date.now(),
        }
        : {
            version: 2,
            submissionId: receiptOrSubmissionId.submissionId,
            targetSessionId: receiptOrSubmissionId.targetSessionId,
            submittedTextDigest: receiptOrSubmissionId.submittedTextDigest
                || hashSideChatSubmittedText(receiptOrSubmissionId.submittedText ?? ''),
            submittedAnnotations: receiptOrSubmissionId.submittedAnnotations,
            acceptedAt: receiptOrSubmissionId.acceptedAt,
        };
    if (!receipt.submissionId) throw new Error('Invalid submission ID');
    const store = getDraftStorage();
    const key = `${FIRST_TURN_RECEIPT_KEY_PREFIX}${receipt.submissionId}`;
    await writeDeviceStorageKey(store, key, JSON.stringify(receipt));
}

/** Retires the temporary per-submission recovery receipt after durable promotion or reset (V2R3-P2-7). */
export async function retireSideChatFirstTurnReceipt(submissionId: string): Promise<void> {
    if (!accountRuntimeCurrent() || !submissionId) return;
    const store = getDraftStorage();
    const key = `${FIRST_TURN_RECEIPT_KEY_PREFIX}${submissionId}`;
    await writeDeviceStorageKey(store, key, null);
}

/** Loads the persisted split layout + utility tab descriptors for `parentRootId` (V3R1-P1-1). */
export function loadPersistedSideChatLayout(parentRootId: string): PersistedSideChatLayoutSnapshot | null {
    if (!accountRuntimeCurrent() || !parentRootId) return null;
    try {
        const raw = getDraftStorage().getString(`${LAYOUT_KEY_PREFIX}${parentRootId}`);
        if (!raw) return null;
        return parsePersistedSideChatLayoutSnapshot(JSON.parse(raw));
    } catch {
        return null;
    }
}

/** Saves or clears the persisted split layout + utility tab descriptors for `parentRootId` (V3R1-P1-1). */
export function savePersistedSideChatLayout(
    parentRootId: string,
    snapshot: PersistedSideChatLayoutSnapshot | null,
): void {
    if (!accountRuntimeCurrent() || !parentRootId) return;
    try {
        const store = getDraftStorage();
        const key = `${LAYOUT_KEY_PREFIX}${parentRootId}`;
        if (!snapshot) {
            store.delete(key);
        } else {
            store.set(key, JSON.stringify(snapshot));
        }
    } catch {
        // Best-effort layout persistence.
    }
}
