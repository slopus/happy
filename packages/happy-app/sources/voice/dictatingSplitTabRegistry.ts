import * as React from 'react';

// Pure pub/sub tracking which Orca split tabs currently own an in-flight voice dictation
// (`connecting | listening | finishing`) so switching to a sibling tab inside the same leaf
// keeps the dictating tab mounted hidden until finalization completes without pulling native
// Expo modules into web-only split chrome (V3R2-P1-3).
const EMPTY_DICTATING_TAB_SET: ReadonlySet<string> = new Set();
const dictatingSplitTabsByStage = new Map<string, Map<string, number>>();
const dictatingSplitTabSnapshots = new Map<string, ReadonlySet<string>>();
const dictatingSplitTabListeners = new Set<() => void>();

function notifyDictatingSplitTabListeners() {
    for (const listener of dictatingSplitTabListeners) listener();
}

export function updateDictatingSplitTab(stageId: string, tabId: string, delta: 1 | -1): void {
    let counts = dictatingSplitTabsByStage.get(stageId);
    if (!counts) {
        if (delta < 0) return;
        counts = new Map();
        dictatingSplitTabsByStage.set(stageId, counts);
    }
    const next = (counts.get(tabId) ?? 0) + delta;
    if (next <= 0) {
        counts.delete(tabId);
    } else {
        counts.set(tabId, next);
    }
    if (counts.size === 0) {
        dictatingSplitTabsByStage.delete(stageId);
        dictatingSplitTabSnapshots.delete(stageId);
    } else {
        dictatingSplitTabSnapshots.set(stageId, new Set(counts.keys()));
    }
    notifyDictatingSplitTabListeners();
}

export function useDictatingSplitTabIds(stageId: string): ReadonlySet<string> {
    const subscribe = React.useCallback((listener: () => void) => {
        dictatingSplitTabListeners.add(listener);
        return () => { dictatingSplitTabListeners.delete(listener); };
    }, []);
    const getSnapshot = React.useCallback(
        () => dictatingSplitTabSnapshots.get(stageId) ?? EMPTY_DICTATING_TAB_SET,
        [stageId],
    );
    return React.useSyncExternalStore(subscribe, getSnapshot, () => EMPTY_DICTATING_TAB_SET);
}
