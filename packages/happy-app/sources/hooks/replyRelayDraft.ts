import * as React from 'react';
import type { AttachmentPreview } from '@/sync/attachmentTypes';
import type { SessionAttachmentSelection } from './useSessionAttachmentDraft';

type ReplyRelayDraftSnapshot = { images: AttachmentPreview[] } | null;

/** The logical conversation's mounted owner supplies one store across execution
 * segments. Nothing is globally cached, persisted, or sent by this helper. */
export function createReplyRelayDraft() {
    let snapshot: ReplyRelayDraftSnapshot = null;
    let text: string | undefined;
    const listeners = new Set<() => void>();
    const notify = () => listeners.forEach(listener => listener());
    const setImages: SessionAttachmentSelection['setImages'] = update => {
        if (!snapshot) return;
        const images = typeof update === 'function' ? update(snapshot.images) : update;
        if (images === snapshot.images) return;
        snapshot = { images: [...images] };
        notify();
    };
    return {
        begin(nextText: string, images: AttachmentPreview[]) {
            text = nextText;
            snapshot = { images: [...images] };
            notify();
        },
        getText: () => text,
        // Keystrokes update synchronously without rerendering the conversation.
        // Before the first relay, the existing session draft owns all input.
        setText(nextText: string) { if (snapshot) text = nextText; },
        getSnapshot: () => snapshot,
        subscribe(listener: () => void) {
            listeners.add(listener);
            return () => { listeners.delete(listener); };
        },
        setImages,
    };
}

export type ReplyRelayDraft = ReturnType<typeof createReplyRelayDraft>;
export const ReplyRelayDraftContext = React.createContext<ReplyRelayDraft | null>(null);
const emptySnapshot = () => null;
const emptySubscribe = () => () => {};

export function useReplyRelayDraft(sessionSelection?: SessionAttachmentSelection): { store: ReplyRelayDraft | null; selection: SessionAttachmentSelection | undefined } {
    const store = React.useContext(ReplyRelayDraftContext);
    const snapshot = React.useSyncExternalStore(store?.subscribe ?? emptySubscribe,
        store?.getSnapshot ?? emptySnapshot, store?.getSnapshot ?? emptySnapshot);
    const images = snapshot?.images;
    const persistSessionImages = sessionSelection?.setImages;
    React.useEffect(() => {
        // Keep the session's normal Web draft current while the conversation
        // store owns the editor, including explicit removal and target remounts.
        if (images && persistSessionImages) persistSessionImages(images);
    }, [images, persistSessionImages]);
    const selection = React.useMemo(() => snapshot && store
        ? { images: snapshot.images, setImages: store.setImages } : undefined, [snapshot, store]);
    return { store, selection };
}
