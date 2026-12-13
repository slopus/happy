import { useCallback, useSyncExternalStore } from 'react';
import { getActiveAccountKey } from '@/auth/accountRuntime';
import type { MessageAnnotation } from './annotationDraft';

export type TransferredAnnotationRecord = {
    annotation: MessageAnnotation;
    number: number;
    targetKey: string;
    targetTitle: string;
    tabId: string;
    targetSessionId?: string;
};

const EMPTY_TRANSFERRED: readonly TransferredAnnotationRecord[] = Object.freeze([]);

let activeAccountKey: string | null = null;
const recordsByParent = new Map<string, readonly TransferredAnnotationRecord[]>();
// Stable per-parent ID -> display number memory so moving #1 out and returning it
// later (which appends it to the draft array) never swaps #1 and #2 (V2R2-P2-3).
const stickyNumbersByParent = new Map<string, Map<string, number>>();
const listeners = new Set<() => void>();

function ensureAccountScope() {
    const key = getActiveAccountKey();
    if (activeAccountKey !== key) {
        activeAccountKey = key;
        recordsByParent.clear();
        stickyNumbersByParent.clear();
    }
}

function getStickyNumbers(parentSessionId: string): Map<string, number> {
    ensureAccountScope();
    let map = stickyNumbersByParent.get(parentSessionId);
    if (!map) {
        map = new Map<string, number>();
        stickyNumbersByParent.set(parentSessionId, map);
    }
    return map;
}

/** Pins current visible ID -> number assignments for a parent before moving or returning items (V2R2-P2-3). */
export function pinAnnotationDisplayNumbers(parentSessionId: string, numbers: ReadonlyMap<string, number>): void {
    if (!parentSessionId || numbers.size === 0) return;
    const sticky = getStickyNumbers(parentSessionId);
    for (const [id, num] of numbers) {
        if (Number.isSafeInteger(num) && num > 0 && !sticky.has(id)) {
            sticky.set(id, num);
        }
    }
}

function notify() {
    listeners.forEach(listener => listener());
}

export function getTransferredAnnotations(parentSessionId: string): readonly TransferredAnnotationRecord[] {
    ensureAccountScope();
    return recordsByParent.get(parentSessionId) ?? EMPTY_TRANSFERRED;
}

/**
 * Computes one stable display number per non-file message annotation shared by
 * transcript badges, composer pills, editors, transferred-badge recording, return
 * transfers, and outbound prompt formatting so file annotations never shift message
 * numbers and moving/returning `#1` never swaps `#1` and `#2` (V2R1-P2-10, V2R2-P2-3).
 */
export function resolveMessageAnnotationNumbers(
    activeAnnotations: readonly MessageAnnotation[],
    transferred: readonly TransferredAnnotationRecord[],
    parentSessionId?: string,
): Map<string, number> {
    ensureAccountScope();
    const numbers = new Map<string, number>();
    const used = new Set<number>();
    for (const entry of transferred) {
        numbers.set(entry.annotation.id, entry.number);
        used.add(entry.number);
    }
    const sticky = parentSessionId ? stickyNumbersByParent.get(parentSessionId) : undefined;
    const activeMessageAnnotations = activeAnnotations.filter(item => !item.file);
    if (sticky) {
        // When both active and transferred sets are empty, reset sticky memory so the next turn starts at #1.
        if (activeMessageAnnotations.length === 0 && transferred.length === 0) {
            stickyNumbersByParent.delete(parentSessionId!);
        } else {
            // Preserve previously assigned stable numbers for active/returned annotations first.
            for (const item of activeMessageAnnotations) {
                if (numbers.has(item.id)) continue;
                const remembered = sticky.get(item.id);
                if (remembered !== undefined && !used.has(remembered)) {
                    numbers.set(item.id, remembered);
                    used.add(remembered);
                }
            }
            // Drop stale sticky entries for annotations that were submitted or deleted.
            const liveIds = new Set([
                ...activeMessageAnnotations.map(item => item.id),
                ...transferred.map(entry => entry.annotation.id),
            ]);
            for (const id of [...sticky.keys()]) {
                if (!liveIds.has(id)) sticky.delete(id);
            }
        }
    }
    let nextNumber = 1;
    for (const item of activeMessageAnnotations) {
        if (numbers.has(item.id)) continue;
        while (used.has(nextNumber)) nextNumber += 1;
        numbers.set(item.id, nextNumber);
        used.add(nextNumber);
        nextNumber += 1;
    }
    return numbers;
}

export function recordTransferredAnnotations(
    parentSessionId: string,
    entries: readonly TransferredAnnotationRecord[],
): void {
    ensureAccountScope();
    if (entries.length === 0) return;
    const sticky = getStickyNumbers(parentSessionId);
    for (const entry of entries) {
        sticky.set(entry.annotation.id, entry.number);
    }
    const current = recordsByParent.get(parentSessionId) ?? EMPTY_TRANSFERRED;
    const incomingById = new Map(entries.map(entry => [entry.annotation.id, entry]));
    const next = [
        ...current.filter(entry => !incomingById.has(entry.annotation.id)),
        ...entries,
    ];
    recordsByParent.set(parentSessionId, next);
    notify();
}

export function removeTransferredAnnotation(parentSessionId: string, annotationId: string): void {
    ensureAccountScope();
    const current = recordsByParent.get(parentSessionId);
    if (!current || current.length === 0) return;
    const removed = current.find(entry => entry.annotation.id === annotationId);
    if (removed) {
        // Keep the returned item's original number in sticky memory so appending it back
        // to the parent draft retains its original badge number (V2R2-P2-3).
        getStickyNumbers(parentSessionId).set(removed.annotation.id, removed.number);
    }
    const next = current.filter(entry => entry.annotation.id !== annotationId);
    if (next.length === current.length) return;
    if (next.length === 0) recordsByParent.delete(parentSessionId);
    else recordsByParent.set(parentSessionId, next);
    notify();
}

export function rebindTransferredTarget(
    parentSessionId: string,
    oldTargetKey: string,
    newTargetKey: string,
    newTabId: string,
    newSessionId: string,
    newTitle?: string,
): void {
    ensureAccountScope();
    const current = recordsByParent.get(parentSessionId);
    if (!current || current.length === 0) return;
    let changed = false;
    const next = current.map(entry => {
        if (entry.targetKey !== oldTargetKey) return entry;
        changed = true;
        return {
            ...entry,
            targetKey: newTargetKey,
            tabId: newTabId,
            targetSessionId: newSessionId,
            targetTitle: newTitle ?? entry.targetTitle,
        };
    });
    if (!changed) return;
    recordsByParent.set(parentSessionId, next);
    notify();
}

export function rebindTransferredAnnotationsById(
    parentSessionId: string,
    annotationIds: readonly string[],
    target: {
        targetKey: string;
        tabId: string;
        targetTitle: string;
        targetSessionId?: string;
    },
): void {
    ensureAccountScope();
    const current = recordsByParent.get(parentSessionId);
    if (!current || current.length === 0 || annotationIds.length === 0) return;
    const idSet = new Set(annotationIds);
    let changed = false;
    const next = current.map(entry => {
        if (!idSet.has(entry.annotation.id)) return entry;
        changed = true;
        return {
            ...entry,
            targetKey: target.targetKey,
            tabId: target.tabId,
            targetTitle: target.targetTitle,
            targetSessionId: target.targetSessionId,
        };
    });
    if (!changed) return;
    recordsByParent.set(parentSessionId, next);
    notify();
}

export function clearTransferredForTarget(parentSessionId: string, targetKeyOrSessionId: string): void {
    ensureAccountScope();
    const current = recordsByParent.get(parentSessionId);
    if (!current || current.length === 0) return;
    const next = current.filter(
        entry => entry.targetKey !== targetKeyOrSessionId && entry.targetSessionId !== targetKeyOrSessionId,
    );
    if (next.length === current.length) return;
    if (next.length === 0) recordsByParent.delete(parentSessionId);
    else recordsByParent.set(parentSessionId, next);
    notify();
}

export function resetTransferredAnnotationsForTest(): void {
    recordsByParent.clear();
    stickyNumbersByParent.clear();
    notify();
}

export function subscribeTransferredAnnotations(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
}

export function useTransferredAnnotations(parentSessionId: string | undefined): readonly TransferredAnnotationRecord[] {
    return useSyncExternalStore(
        subscribeTransferredAnnotations,
        useCallback(
            () => (parentSessionId ? getTransferredAnnotations(parentSessionId) : EMPTY_TRANSFERRED),
            [parentSessionId],
        ),
        () => EMPTY_TRANSFERRED,
    );
}
