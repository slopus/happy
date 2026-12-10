import * as React from 'react';
import { act } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
// @ts-expect-error react-test-renderer has no declarations in this workspace.
import TestRenderer from 'react-test-renderer';
import { FrozenAttachmentList } from './FrozenAttachmentList';
import { imageViewer, useImageViewerStore } from '@/sync/imageViewer';
import { openDocumentAttachment } from '@/sync/openDocumentAttachment';
import type { FrozenAttachmentReader } from '@/sync/frozenContextAttachments';
import { DesktopReadingWidthContext } from './DesktopReadingWidth';
const callbacks = vi.hoisted(() => ({ store: null as null | (() => void), cache: null as null | (() => void) }));
vi.mock('react-native', () => ({ ActivityIndicator: 'ActivityIndicator', Pressable: 'Pressable', Text: 'Text', View: 'View' }));
vi.mock('@expo/vector-icons', () => ({ Ionicons: 'Ionicons' }));
vi.mock('react-native-unistyles', () => ({ StyleSheet: { create: (factory: (theme: unknown) => object) => factory({}) },
    useUnistyles: () => ({ theme: { colors: { text: 'text', textSecondary: 'secondary', divider: 'divider', surfacePressed: 'pressed', surfaceHigh: 'surface', textDestructive: 'error' } } }) }));
vi.mock('@/sync/storage', () => ({ storage: { subscribe: (callback: () => void) => { callbacks.store = callback; return () => { callbacks.store = null; }; } } }));
vi.mock('@/sync/attachmentCacheContext', () => ({ subscribeAttachmentCache: (callback: () => void) => { callbacks.cache = callback; return () => { callbacks.cache = null; }; } }));
vi.mock('@/sync/openDocumentAttachment', () => ({ openDocumentAttachment: vi.fn().mockResolvedValue(undefined) }));
vi.mock('./tools/views/MediaAttachmentPlayer', () => ({ MediaAttachmentPlayer: 'MediaAttachmentPlayer' }));
vi.mock('@/text', () => ({ t: (key: string, params?: { name: string }) => key === 'imageUpload.documentOpen' ? `Open ${params?.name}` : key }));
vi.mock('./layout', () => ({ layout: { maxWidth: 800 } }));
let renderer: any;
let valid: boolean;
let reader: FrozenAttachmentReader;
const release = vi.fn();
const attachment = { id: 'saved-image', name: 'reference.png', size: 1234, kind: 'image' as const, mimeType: 'image/png' };
beforeEach(() => {
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    vi.clearAllMocks(); valid = true;
    reader = { list: () => [attachment], isCurrent: () => valid,
        resolve: vi.fn().mockResolvedValue({ uri: 'blob:private-file', headers: {}, isCurrent: () => valid, release }) };
    renderer = null; imageViewer.close(); imageViewer.clear();
});
afterEach(() => { if (renderer) act(() => renderer.unmount()); });
async function mount() { await act(async () => { renderer = TestRenderer.create(<FrozenAttachmentList reader={reader} messageId="frozen:snapshot:item" />); }); }
const row = () => renderer.root.findByProps({ testID: 'frozen-attachment-saved-image' });
async function open() { await act(async () => { row().props.onPress(); }); }
it('shows original attachment names without automatic fetches and opens images on tap', async () => {
    await mount();
    expect(JSON.stringify(renderer.toJSON())).toContain('reference.png');
    expect(reader.resolve).not.toHaveBeenCalled();
    await open();
    expect(reader.resolve).toHaveBeenCalledWith('saved-image');
    expect(useImageViewerStore.getState()).toMatchObject({ visible: true, sources: [{ uri: 'blob:private-file', filename: 'reference.png' }] });
    expect(release).not.toHaveBeenCalled();
    act(() => imageViewer.close());
    expect(release).toHaveBeenCalledTimes(1);
});
it('opens documents through the existing named share/download action and releases bytes', async () => {
    reader.list = () => [{ ...attachment, name: 'notes.pdf', kind: 'file', mimeType: 'application/pdf' }];
    await mount(); await open();
    expect(openDocumentAttachment).toHaveBeenCalledWith('blob:private-file', 'notes.pdf', 'application/pdf');
    expect(release).toHaveBeenCalledTimes(1);
    expect(useImageViewerStore.getState().visible).toBe(false);
});
it('shows an explicit unavailable state after a failed attachment read', async () => {
    vi.mocked(reader.resolve).mockRejectedValue(new Error('source unavailable'));
    await mount(); await open();
    expect(JSON.stringify(renderer.toJSON())).toContain('sessionShare.attachmentUnavailable');
    expect(useImageViewerStore.getState().visible).toBe(false);
    expect(openDocumentAttachment).not.toHaveBeenCalled();
});
it('closes and releases an image when its account or archive becomes invalid', async () => {
    await mount(); await open();
    await act(async () => { valid = false; callbacks.store?.(); });
    expect(useImageViewerStore.getState().visible).toBe(false);
    expect(release).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(renderer.toJSON())).toContain('sessionShare.attachmentUnavailable');
});
it('does not expose late bytes after the row unmounts', async () => {
    let resolve!: (value: any) => void;
    vi.mocked(reader.resolve).mockImplementation(() => new Promise(done => { resolve = done; }));
    await mount();
    act(() => row().props.onPress());
    act(() => renderer.unmount()); renderer = null;
    await act(async () => resolve({ uri: 'blob:late', headers: {}, release }));
    expect(release).toHaveBeenCalledTimes(1);
    expect(useImageViewerStore.getState().visible).toBe(false);
});
it('renders no wrapper or spacing for text-only saved history messages', async () => {
    reader.list = () => [];
    await mount();
    expect(renderer.toJSON()).toBeNull();
    expect(reader.resolve).not.toHaveBeenCalled();
});
it('keeps document source alive until the share/download operation finishes', async () => {
    reader.list = () => [{ ...attachment, name: 'notes.pdf', kind: 'file', mimeType: 'application/pdf' }];
    let complete!: () => void;
    vi.mocked(openDocumentAttachment).mockImplementationOnce(() => new Promise<void>(resolve => { complete = resolve; }));
    await mount(); await open();
    expect(release).not.toHaveBeenCalled();
    await act(async () => complete());
    expect(release).toHaveBeenCalledTimes(1);
});
it('uses the session reading width for standalone inherited attachments', async () => {
    await act(async () => { renderer = TestRenderer.create(<DesktopReadingWidthContext.Provider value={620}>
        <FrozenAttachmentList reader={reader} messageId="frozen:snapshot:item" />
    </DesktopReadingWidthContext.Provider>); });
    const list = renderer.root.findAllByType('View').find((node: any) => Array.isArray(node.props.style)
        && node.props.style.some((style: any) => style?.maxWidth === 620));
    expect(list?.props.style).toContainEqual(expect.objectContaining({ width: '100%', alignSelf: 'center', paddingHorizontal: 16 }));
});
