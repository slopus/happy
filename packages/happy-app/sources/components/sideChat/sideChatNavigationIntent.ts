import { create } from 'zustand';

export const SIDE_CHAT_OPEN_INTENT_TTL_MS = 10_000;

export type SideChatOpenIntent = {
    requestId: number;
    parentRootId: string;
    /** Optional child side-chat session root ID to open & focus directly in the split pane. */
    targetSessionId?: string;
    createdAt: number;
};

type SideChatNavigationIntentState = {
    accountKey: string | null;
    seq: number;
    pendingOpenIntent: SideChatOpenIntent | null;
    /** Active/focused side-chat child session root ID per parent conversation (for sidebar tree highlighting). */
    activeSideChatByParent: Record<string, string | null>;
    ensureAccount: (accountKey: string | null) => void;
    requestOpenSideChat: (parentRootId: string, targetSessionId?: string) => number;
    consumeOpenSideChat: (requestId: number) => void;
    clearOpenIntent: () => void;
    setActiveSideChat: (parentRootId: string, childSessionId: string | null) => void;
    resetAll: () => void;
    resetForTest: () => void;
};

export const useSideChatNavigationIntentStore = create<SideChatNavigationIntentState>((set) => ({
    accountKey: null,
    seq: 0,
    pendingOpenIntent: null,
    activeSideChatByParent: {},

    ensureAccount: (accountKey) => {
        set((state) => {
            if (state.accountKey === accountKey) return state;
            return {
                accountKey,
                pendingOpenIntent: null,
                activeSideChatByParent: {},
            };
        });
    },

    requestOpenSideChat: (parentRootId, targetSessionId) => {
        let nextId = 0;
        set((state) => {
            nextId = state.seq + 1;
            return {
                seq: nextId,
                pendingOpenIntent: {
                    requestId: nextId,
                    parentRootId,
                    ...(targetSessionId ? { targetSessionId } : {}),
                    createdAt: Date.now(),
                },
            };
        });
        return nextId;
    },

    consumeOpenSideChat: (requestId) => {
        set((state) => {
            if (state.pendingOpenIntent?.requestId !== requestId) return state;
            return { pendingOpenIntent: null };
        });
    },

    clearOpenIntent: () => {
        set((state) => (state.pendingOpenIntent === null ? state : { pendingOpenIntent: null }));
    },

    setActiveSideChat: (parentRootId, childSessionId) => {
        set((state) => {
            const current = state.activeSideChatByParent[parentRootId] ?? null;
            if (current === childSessionId) return state;
            if (childSessionId === null) {
                const next = { ...state.activeSideChatByParent };
                delete next[parentRootId];
                return { activeSideChatByParent: next };
            }
            return {
                activeSideChatByParent: {
                    ...state.activeSideChatByParent,
                    [parentRootId]: childSessionId,
                },
            };
        });
    },

    resetAll: () => {
        set({
            accountKey: null,
            seq: 0,
            pendingOpenIntent: null,
            activeSideChatByParent: {},
        });
    },

    resetForTest: () => {
        set({
            accountKey: null,
            seq: 0,
            pendingOpenIntent: null,
            activeSideChatByParent: {},
        });
    },
}));
