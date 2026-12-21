import * as React from 'react';
import { getActiveAccountKey } from '@/auth/accountRuntime';
import type { AttachmentPreview } from '@/sync/attachmentTypes';
import type { SessionAttachmentSelection } from './useSessionAttachmentDraft';
// Keep local blob references for returning to a source session. A document reload
// releases them; no attachment bytes or authentication data are persisted here.
const drafts = new Map<string, AttachmentPreview[]>();
const listeners = new Set<() => void>();
const empty: AttachmentPreview[] = [];
function subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; }
function draftKey(sessionId: string): string { return JSON.stringify([getActiveAccountKey(), sessionId]); }
function notify() { listeners.forEach(listener => listener()); }
export function getSessionAttachmentDraft(sessionId: string): AttachmentPreview[] {
    return drafts.get(draftKey(sessionId)) ?? empty;
}
export function clearSessionAttachmentDraft(sessionId: string): void {
    const key = draftKey(sessionId);
    if (!drafts.has(key)) return;
    drafts.delete(key);
    notify();
}
export function transferSessionAttachmentDraft(fromSessionId: string, toSessionId: string): void {
    if (!fromSessionId || !toSessionId || fromSessionId === toSessionId) return;
    const fromKey = draftKey(fromSessionId);
    const incoming = drafts.get(fromKey);
    if (!incoming?.length) return;
    const toKey = draftKey(toSessionId);
    const existing = drafts.get(toKey) ?? empty;
    const existingIds = new Set(existing.map(item => item.id));
    const merged = [...existing, ...incoming.filter(item => !existingIds.has(item.id))];
    drafts.delete(fromKey);
    if (merged.length) drafts.set(toKey, merged);
    else drafts.delete(toKey);
    notify();
}
export function useSessionAttachmentDraft(sessionId: string): SessionAttachmentSelection {
    const key = draftKey(sessionId);
    const images = React.useSyncExternalStore(subscribe, () => drafts.get(key) ?? empty, () => empty);
    const setImages = React.useCallback<SessionAttachmentSelection['setImages']>(update => {
        const next = typeof update === 'function' ? update(drafts.get(key) ?? empty) : update;
        if (next.length) drafts.set(key, next); else drafts.delete(key);
        notify();
    }, [key]);
    return { images, setImages };
}
