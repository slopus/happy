import { create } from 'zustand';

export const SESSION_ACTIVITY_INTENT_TTL_MS = 10_000;

export type OpenPrWatchPanelIntent = {
    requestId: number;
    sessionId: string;
    accountKey: string | null | undefined;
    createdAt: number;
};

export type OpenSplitSessionIntent = {
    requestId: number;
    targetSessionId: string;
    accountKey: string | null | undefined;
    createdAt: number;
};

type SessionActivityNavigationIntentState = {
    /** undefined = cold boot before account adoption; null = explicitly signed out / reset; string = active account key. */
    accountKey: string | null | undefined;
    seq: number;
    pendingPrWatchIntent: OpenPrWatchPanelIntent | null;
    pendingSplitIntent: OpenSplitSessionIntent | null;
    /** Active PC Web session root currently capable of hosting a right split pane. */
    activeSplitHostRootId: string | null;
    ensureAccount: (accountKey: string | null) => void;
    requestOpenPrWatchPanel: (sessionId: string, accountKey?: string | null) => number;
    consumeOpenPrWatchPanel: (requestId: number) => void;
    requestOpenInSplitPane: (targetSessionId: string, accountKey?: string | null) => number;
    consumeOpenInSplitPane: (requestId: number) => void;
    setActiveSplitHostRootId: (rootId: string | null) => void;
    resetAll: () => void;
    resetForTest: () => void;
};

export const useSessionActivityNavigationIntentStore = create<SessionActivityNavigationIntentState>((set) => ({
    accountKey: undefined,
    seq: 0,
    pendingPrWatchIntent: null,
    pendingSplitIntent: null,
    activeSplitHostRootId: null,

    ensureAccount: (accountKey) => {
        set((state) => {
            if (state.accountKey === accountKey) return state;
            // Cold-start adoption: an intent created before the first ensureAccount call
            // (e.g. from ComposeHome on boot) inherits the initial active account key
            // instead of being discarded on first SessionView mount.
            if (state.accountKey === undefined && accountKey !== null) {
                return {
                    accountKey,
                    pendingPrWatchIntent: state.pendingPrWatchIntent
                        ? { ...state.pendingPrWatchIntent, accountKey }
                        : null,
                    pendingSplitIntent: state.pendingSplitIntent
                        ? { ...state.pendingSplitIntent, accountKey }
                        : null,
                };
            }
            return {
                accountKey,
                pendingPrWatchIntent: null,
                pendingSplitIntent: null,
                activeSplitHostRootId: null,
            };
        });
    },

    requestOpenPrWatchPanel: (sessionId, accountKey) => {
        let nextId = 0;
        set((state) => {
            const effectiveAccount = accountKey !== undefined ? accountKey : state.accountKey;
            const accountChanged = accountKey !== undefined && state.accountKey !== undefined && effectiveAccount !== state.accountKey;
            nextId = state.seq + 1;
            return {
                ...(accountKey !== undefined ? { accountKey: effectiveAccount } : {}),
                seq: nextId,
                ...(accountChanged ? { pendingSplitIntent: null, activeSplitHostRootId: null } : {}),
                pendingPrWatchIntent: {
                    requestId: nextId,
                    sessionId,
                    accountKey: effectiveAccount,
                    createdAt: Date.now(),
                },
            };
        });
        return nextId;
    },

    consumeOpenPrWatchPanel: (requestId) => {
        set((state) => (
            state.pendingPrWatchIntent?.requestId === requestId
                ? { pendingPrWatchIntent: null }
                : state
        ));
    },

    requestOpenInSplitPane: (targetSessionId, accountKey) => {
        let nextId = 0;
        set((state) => {
            const effectiveAccount = accountKey !== undefined ? accountKey : state.accountKey;
            const accountChanged = accountKey !== undefined && state.accountKey !== undefined && effectiveAccount !== state.accountKey;
            nextId = state.seq + 1;
            return {
                ...(accountKey !== undefined ? { accountKey: effectiveAccount } : {}),
                seq: nextId,
                ...(accountChanged ? { pendingPrWatchIntent: null, activeSplitHostRootId: null } : {}),
                pendingSplitIntent: {
                    requestId: nextId,
                    targetSessionId,
                    accountKey: effectiveAccount,
                    createdAt: Date.now(),
                },
            };
        });
        return nextId;
    },

    consumeOpenInSplitPane: (requestId) => {
        set((state) => (
            state.pendingSplitIntent?.requestId === requestId
                ? { pendingSplitIntent: null }
                : state
        ));
    },

    setActiveSplitHostRootId: (rootId) => {
        set((state) => (state.activeSplitHostRootId === rootId ? state : { activeSplitHostRootId: rootId }));
    },

    resetAll: () => {
        set({
            accountKey: undefined,
            seq: 0,
            pendingPrWatchIntent: null,
            pendingSplitIntent: null,
            activeSplitHostRootId: null,
        });
    },

    resetForTest: () => {
        set({
            accountKey: undefined,
            seq: 0,
            pendingPrWatchIntent: null,
            pendingSplitIntent: null,
            activeSplitHostRootId: null,
        });
    },
}));
