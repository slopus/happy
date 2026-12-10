export interface ArchivedSignalSession {
    on?: (event: 'archived', listener: () => void) => unknown;
    off?: (event: 'archived', listener: () => void) => unknown;
}

/**
 * Binds an `archived` signal listener to the active session client and safely
 * rebinds it across offline reconnection session swaps without leaking stale
 * listeners or firing during delegated worker retirement.
 */
export function createSessionArchivedBinder<TSession extends ArchivedSignalSession>(opts: {
    getCurrentSession: () => TSession;
    isSuppressed?: () => boolean;
    onArchived: () => void;
}): { bind: () => void; unbind: () => void } {
    let unbindCurrent: (() => void) | undefined;

    const unbind = () => {
        unbindCurrent?.();
        unbindCurrent = undefined;
    };

    const bind = () => {
        unbind();
        const boundSession = opts.getCurrentSession();
        const listener = () => {
            if (boundSession !== opts.getCurrentSession() || opts.isSuppressed?.()) return;
            opts.onArchived();
        };
        boundSession.on?.('archived', listener);
        unbindCurrent = () => {
            boundSession.off?.('archived', listener);
        };
    };

    return { bind, unbind };
}
