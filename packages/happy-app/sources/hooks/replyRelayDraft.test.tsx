import * as React from 'react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error react-test-renderer does not publish declarations.
import TestRenderer from 'react-test-renderer';
import type { AttachmentPreview } from '@/sync/attachmentTypes';
import { createReplyRelayDraft, ReplyRelayDraftContext, useReplyRelayDraft } from './replyRelayDraft';
import { useSessionAttachmentDraft } from './useSessionAttachmentDraft.web';

vi.mock('@/auth/accountRuntime', () => ({ getActiveAccountKey: () => 'relay-draft-test-account' }));

const image = (id: string): AttachmentPreview => ({ id, uri: `file:///${id}.png`,
    width: 100, height: 100, mimeType: 'image/png', size: 20, name: `${id}.png` });

describe('reply relay draft continuity', () => {
    const renderers: Array<{ unmount(): void }> = [];
    beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
    afterEach(() => { for (const renderer of renderers.splice(0)) act(() => renderer.unmount()); });

    it('keeps native and Web draft ownership unchanged until a relay starts', () => {
        const store = createReplyRelayDraft();
        store.setText('Ordinary input');
        store.setImages([image('unrelated')]);
        expect(store.getText()).toBeUndefined();
        expect(store.getSnapshot()).toBeNull();
        let observed!: ReturnType<typeof useReplyRelayDraft>;
        function Harness() { observed = useReplyRelayDraft(); return null; }
        act(() => { renderers.push(TestRenderer.create(<ReplyRelayDraftContext.Provider value={store}><Harness /></ReplyRelayDraftContext.Provider>)); });
        expect(observed.store).toBe(store);
        expect(observed.selection).toBeUndefined();
        act(() => store.begin('Draft from the source', [image('source')]));
        expect(observed.selection?.images).toEqual([image('source')]);
    });

    it('preserves text and attachment edits made during a relay across execution-view remounts', () => {
        const store = createReplyRelayDraft();
        let observed!: ReturnType<typeof useReplyRelayDraft>;
        let initializedText: string | undefined;
        function Harness() {
            observed = useReplyRelayDraft();
            const [initial] = React.useState(() => observed.store?.getText());
            initializedText = initial;
            return null;
        }
        let renderer!: { update(node: React.ReactNode): void; unmount(): void };
        const view = (key: string) => <ReplyRelayDraftContext.Provider value={store}><Harness key={key} /></ReplyRelayDraftContext.Provider>;
        act(() => { renderer = TestRenderer.create(view('source')); renderers.push(renderer); });
        act(() => store.begin('Draft at click time', [image('one')]));
        const snapshot = store.getSnapshot();
        store.setText('New characters typed while the target starts');
        expect(store.getSnapshot()).toBe(snapshot);
        act(() => observed.selection!.setImages(current => [...current, image('two')]));
        act(() => observed.selection!.setImages(current => current.filter(item => item.id !== 'one')));
        act(() => renderer.update(view('target')));
        expect(initializedText).toBe('New characters typed while the target starts');
        expect(observed.selection?.images).toEqual([image('two')]);
    });

    it('retains explicit empty clears without resurrecting captured content', () => {
        const store = createReplyRelayDraft();
        store.begin('Original draft', [image('old')]);
        store.setText('');
        store.setImages([]);
        expect(store.getText()).toBe('');
        expect(store.getSnapshot()).toEqual({ images: [] });
        const snapshot = store.getSnapshot();
        expect(store.getSnapshot()).toBe(snapshot);
        let observed!: ReturnType<typeof useReplyRelayDraft>;
        function Harness() { observed = useReplyRelayDraft(); return null; }
        act(() => { renderers.push(TestRenderer.create(<ReplyRelayDraftContext.Provider value={store}><Harness /></ReplyRelayDraftContext.Provider>)); });
        expect(observed.store?.getText()).toBe('');
        expect(observed.selection?.images).toEqual([]);
    });

    it('isolates separate owners and does not notify transcript readers for text edits', () => {
        const first = createReplyRelayDraft(), second = createReplyRelayDraft();
        const notify = vi.fn(); first.subscribe(notify);
        first.begin('First account', [image('first')]);
        second.begin('Other root or account', [image('second')]);
        notify.mockClear();
        first.setText('First account edited');
        expect(notify).not.toHaveBeenCalled();
        first.setImages([]);
        expect(notify).toHaveBeenCalledOnce();
        expect(second.getText()).toBe('Other root or account');
        expect(second.getSnapshot()).toEqual({ images: [image('second')] });
        const nextMount = createReplyRelayDraft();
        expect(nextMount.getText()).toBeUndefined();
        expect(nextMount.getSnapshot()).toBeNull();
    });

    it('has no selection or store outside the owning provider', () => {
        let observed!: ReturnType<typeof useReplyRelayDraft>;
        function Harness() { observed = useReplyRelayDraft(); return null; }
        act(() => { renderers.push(TestRenderer.create(<Harness />)); });
        expect(observed).toEqual({ store: null, selection: undefined });
    });

    it('keeps removed source attachments removed after a failed relay and a fresh route mount', () => {
        const store = createReplyRelayDraft();
        let observed!: ReturnType<typeof useReplyRelayDraft>;
        let fallback!: ReturnType<typeof useSessionAttachmentDraft>;
        function Harness() {
            fallback = useSessionAttachmentDraft('failed-relay-source');
            observed = useReplyRelayDraft(fallback);
            return null;
        }
        let renderer!: { update(node: React.ReactNode): void; unmount(): void };
        const view = (owner: ReturnType<typeof createReplyRelayDraft>, key: string) => (
            <ReplyRelayDraftContext.Provider value={owner}><Harness key={key} /></ReplyRelayDraftContext.Provider>
        );
        act(() => { renderer = TestRenderer.create(view(store, 'source')); renderers.push(renderer); });
        act(() => fallback.setImages([image('removed')]));
        act(() => store.begin('Keep this draft after failure', fallback.images));
        act(() => observed.selection!.setImages([]));
        expect(fallback.images).toEqual([]);
        act(() => renderer.update(view(createReplyRelayDraft(), 'reopened-source')));
        expect(observed.selection).toBeUndefined();
        expect(fallback.images).toEqual([]);
    });

    it('persists carried attachments into the target fallback for a later fresh route mount', () => {
        const store = createReplyRelayDraft();
        let observed!: ReturnType<typeof useReplyRelayDraft>;
        let fallback!: ReturnType<typeof useSessionAttachmentDraft>;
        function Harness({ sessionId }: { sessionId: string }) {
            fallback = useSessionAttachmentDraft(sessionId);
            observed = useReplyRelayDraft(fallback);
            return null;
        }
        let renderer!: { update(node: React.ReactNode): void; unmount(): void };
        const view = (owner: ReturnType<typeof createReplyRelayDraft>, sessionId: string, key: string) => (
            <ReplyRelayDraftContext.Provider value={owner}><Harness key={key} sessionId={sessionId} /></ReplyRelayDraftContext.Provider>
        );
        act(() => { renderer = TestRenderer.create(view(store, 'carried-source', 'source')); renderers.push(renderer); });
        act(() => fallback.setImages([image('carried')]));
        act(() => store.begin('Unsent next turn', fallback.images));
        act(() => renderer.update(view(store, 'carried-target', 'target')));
        expect(observed.selection?.images).toEqual([image('carried')]);
        expect(fallback.images).toEqual([image('carried')]);
        act(() => renderer.update(view(createReplyRelayDraft(), 'carried-target', 'reopened-target')));
        expect(observed.selection).toBeUndefined();
        expect(fallback.images).toEqual([image('carried')]);
    });
});
