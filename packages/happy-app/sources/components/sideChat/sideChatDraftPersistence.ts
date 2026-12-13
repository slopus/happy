import type {
    PersistedSideChatDraft,
    PersistedSideChatLayoutSnapshot,
    PersistedUtilityTab,
    SideChatFirstTurnReceipt,
} from './sideChatDraftPersistence.shared';
export {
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

// Native / Node stub: Side Chat split pane is PC Web only.
export function loadPersistedSideChatDrafts(_parentRootId: string): PersistedSideChatDraft[] {
    return [];
}

export function savePersistedSideChatDrafts(_parentRootId: string, _drafts: readonly PersistedSideChatDraft[]): void {}

export async function flushPersistedSideChatDrafts(_parentRootId?: string): Promise<void> {}

export function getSideChatFirstTurnReceipt(_submissionId: string): SideChatFirstTurnReceipt | null {
    return null;
}

export function hasSideChatFirstTurnReceipt(_submissionId: string): boolean {
    return false;
}

export async function recordSideChatFirstTurnReceipt(_receiptOrSubmissionId: SideChatFirstTurnReceipt | string): Promise<void> {}

export async function retireSideChatFirstTurnReceipt(_submissionId: string): Promise<void> {}

export function loadPersistedSideChatLayout(_parentRootId: string): PersistedSideChatLayoutSnapshot | null {
    return null;
}

export function savePersistedSideChatLayout(_parentRootId: string, _snapshot: PersistedSideChatLayoutSnapshot | null): void {}
