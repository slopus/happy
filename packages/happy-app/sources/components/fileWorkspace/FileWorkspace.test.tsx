import * as React from 'react';
import { act } from 'react';
// @ts-expect-error react-test-renderer has no declarations.
import TestRenderer from 'react-test-renderer';
import { beforeEach, expect, it, vi } from 'vitest';
import { AnnotatableFile, FileAnnotationControls, FileAnnotationPanel, FileAnnotationHint } from '@/components/annotations/MessageAnnotations';
import { FileWorkspaceController } from './controller';
const state = vi.hoisted(() => ({ skin: 'gingham', reduced: false, alert: vi.fn(), prepareMotionClose: vi.fn(), cancelMotionStartup: vi.fn() }));
const theme = vi.hoisted(() => ({ dark: true, colors: {
    surface: '#101820', surfaceSelected: '#354550', surfacePressed: '#283640', divider: '#445566', text: '#ffffff', textSecondary: '#aabbcc', textLink: '#77aaff',
    desktopSkin: { readingSolid: '#151a21', readingCompact: 'rgba(21,26,33,0.70)', readingWide: 'rgba(21,26,33,0.51)' },
} }));
vi.mock('react-native', () => ({ Platform: { OS: 'web' }, View: 'View', ScrollView: 'ScrollView', ActivityIndicator: 'ActivityIndicator' }));
vi.mock('react-native-unistyles', () => ({ StyleSheet: { hairlineWidth: 1 }, useUnistyles: () => ({ theme }) }));
vi.mock('@/sync/storage', () => ({ useLocalSetting: () => state.skin }));
vi.mock('@/hooks/useReducedTransparency', () => ({ useReducedTransparency: () => state.reduced }));
vi.mock('@/modal', () => ({ Modal: { alert: state.alert } }));
vi.mock('@/text', () => ({ t: (key: string) => key }));
vi.mock('@/components/StyledText', () => ({ Text: 'Text' }));
vi.mock('@/components/markdown/MarkdownView', () => ({ MarkdownView: 'MarkdownView' }));
vi.mock('@/components/CodeEditor', () => ({ CodeEditor: 'CodeEditor' }));
vi.mock('./WorkspaceButton', () => ({ WorkspaceButton: 'WorkspaceButton' }));
vi.mock('./FileTabContextMenu', () => ({ FileTabContextMenu: 'TabMenu' }));
vi.mock('./VersionHistoryPanel', () => ({ VersionHistoryPanel: 'VersionHistoryPanel' }));
vi.mock('./ArtifactPreview', () => ({ ArtifactPreview: 'ArtifactPreview' }));
vi.mock('./HtmlFilePreview', () => ({ HtmlFilePreview: 'HtmlFilePreview' }));
vi.mock('./WorkspaceDirectoryPreview', () => ({ WorkspaceDirectoryPreview: 'WorkspaceDirectoryPreview' }));
vi.mock('./WorkspaceMediaPreview', () => ({ WorkspaceMediaPreview: 'WorkspaceMediaPreview' }));
vi.mock('@/components/motionWorkbench/MotionWorkbench', async () => {
    const React = await import('react');
    return { MotionWorkbench: React.forwardRef((props: any, ref) => {
        React.useImperativeHandle(ref, () => ({ prepareClose: state.prepareMotionClose, cancelStartup: state.cancelMotionStartup }));
        return React.createElement('MotionWorkbench', props);
    }) };
});
import { FileWorkspaceContext } from './context';
import { FileWorkspace, FileWorkspaceResizeHandle } from './FileWorkspace';
let controller: FileWorkspaceController;
let maximized = false;
let expanded = true;
const toggleTree = vi.fn();
const openReference = vi.fn();
function Harness({ sessionId = 's', readOnly = false, readingSurface, locationRequest, motionRequest }: { sessionId?: string; readOnly?: boolean; readingSurface?: 'wide' | 'compact' | 'inherited'; locationRequest?: { path: string; line: number; column: number | null }; motionRequest?: { id: number; sessionId: string; path: string } }) {
    const snapshot = React.useSyncExternalStore(controller.subscribe, controller.getSnapshot);
    const value = { enabled: true, readOnly, locationRequest, motionRequest, root: '/work', snapshot, controller, maximized, setMaximized: vi.fn(),
        versions: { currentForHash: () => null }, setReference: vi.fn(), openReference } as any;
    return <FileWorkspaceContext.Provider value={value}><FileWorkspace sessionId={sessionId} readingSurface={readingSurface} fileTreeExpanded={expanded} onToggleFileTree={toggleTree} /></FileWorkspaceContext.Provider>;
}
beforeEach(async () => {
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    controller = new FileWorkspaceController({ root: '/work', read: async () => ({ content: '# Base', hash: 'base' }), write: async () => ({ hash: 'saved' }) });
    await controller.open('a.md'); await controller.open('b.md'); await controller.open('c.md');
    maximized = false; expanded = true; state.reduced = false; state.skin = 'gingham'; state.alert.mockReset(); state.prepareMotionClose.mockReset().mockResolvedValue(true); toggleTree.mockReset(); openReference.mockReset();
    state.cancelMotionStartup.mockReset().mockResolvedValue(undefined);
});
it.each(['code', 'tab', 'workspace', 'switch'])('waits for the pending film binding to close before the explicit %s action', async action => {
    await controller.open('one/mh.json');
    let renderer: any, finish!: () => void;
    state.cancelMotionStartup.mockReturnValue(new Promise<void>(resolve => { finish = resolve; }));
    await act(async () => { renderer = TestRenderer.create(<Harness />); });
    await act(async () => {
        if (action === 'code') renderer.root.findByProps({ label: 'fileWorkspace.code' }).props.onPress();
        if (action === 'tab') renderer.root.findByProps({ label: 'fileWorkspace.closeTab: /work/one/mh.json' }).props.onPress();
        if (action === 'workspace') renderer.root.findByProps({ label: 'fileWorkspace.close' }).props.onPress();
        if (action === 'switch') await controller.open('two/mh.json');
    });
    expect(state.cancelMotionStartup).toHaveBeenCalledOnce();
    expect(renderer.root.findByType('MotionWorkbench').props.projectPath).toBe('/work/one');
    expect(controller.getSnapshot().open).toBe(true);
    expect(controller.getSnapshot().tabs).toContain('/work/one/mh.json');
    await act(async () => finish());
    if (action === 'switch') expect(renderer.root.findByType('MotionWorkbench').props.projectPath).toBe('/work/two');
    else expect(renderer.root.findAllByType('MotionWorkbench')).toHaveLength(0);
    if (action === 'tab') expect(controller.getSnapshot().tabs).not.toContain('/work/one/mh.json');
    if (action === 'workspace') expect(controller.getSnapshot().open).toBe(false);
    act(() => renderer.unmount());
});
it.each(['code', 'switch'])('preserves the film UI when the explicit %s cancellation throws', async action => {
    await controller.open('one/mh.json');
    let renderer: any;
    state.cancelMotionStartup.mockRejectedValue(new Error('Close failed'));
    await act(async () => { renderer = TestRenderer.create(<Harness />); });
    await act(async () => {
        if (action === 'code') renderer.root.findByProps({ label: 'fileWorkspace.code' }).props.onPress();
        else await controller.open('two/mh.json');
    });
    expect(renderer.root.findByType('MotionWorkbench').props).toMatchObject({ projectPath: '/work/one', visible: true });
    expect(controller.getSnapshot().active).toBe('/work/one/mh.json');
    expect(state.alert).toHaveBeenCalledWith('motionWorkbench.title', 'Close failed');
    act(() => renderer.unmount());
});
it.each(['code', 'tab', 'workspace'])('ignores an older %s close result after another film is opened', async action => {
    await controller.open('two/mh.json');
    let renderer: any, finish!: () => void;
    await act(async () => { renderer = TestRenderer.create(<Harness />); });
    await act(async () => renderer.root.findByProps({ label: 'fileWorkspace.code' }).props.onPress());
    await act(async () => controller.open('one/mh.json'));
    state.cancelMotionStartup.mockReturnValue(new Promise<void>(resolve => { finish = resolve; }));
    const opens: boolean[] = [];
    const stop = controller.subscribe(() => opens.push(controller.getSnapshot().open));
    await act(async () => {
        const label = action === 'code' ? 'fileWorkspace.code' : action === 'tab' ? 'fileWorkspace.closeTab: /work/one/mh.json' : 'fileWorkspace.close';
        renderer.root.findByProps({ label }).props.onPress();
    });
    await act(async () => controller.open('two/mh.json'));
    await act(async () => renderer.root.findByProps({ testID: 'workspace-open-motion' }).props.onPress());
    await act(async () => finish());
    expect(controller.getSnapshot()).toMatchObject({ active: '/work/two/mh.json', open: true });
    expect(renderer.root.findByType('MotionWorkbench').props).toMatchObject({ projectPath: '/work/two', visible: true });
    if (action === 'tab') expect(controller.getSnapshot().tabs).toContain('/work/one/mh.json');
    if (action === 'workspace') expect(opens).not.toContain(false);
    stop();
    act(() => renderer.unmount());
});
it('ignores an older close failure after a newer film workspace is ready', async () => {
    await controller.open('one/mh.json');
    let renderer: any, fail!: (error: Error) => void;
    state.cancelMotionStartup.mockReturnValueOnce(new Promise<void>((_resolve, reject) => { fail = reject; }));
    await act(async () => { renderer = TestRenderer.create(<Harness />); });
    await act(async () => renderer.root.findByProps({ label: 'fileWorkspace.code' }).props.onPress());
    await act(async () => controller.open('two/mh.json'));
    await act(async () => fail(new Error('Obsolete close failure')));
    expect(renderer.root.findByType('MotionWorkbench').props).toMatchObject({ projectPath: '/work/two', visible: true });
    expect(state.alert).not.toHaveBeenCalled();
    act(() => renderer.unmount());
});
it('opens a movie directly, follows its saved title, and keeps configuration code an explicit choice', async () => {
    await controller.open('movie/mh.json');
    let renderer: any;
    await act(async () => { renderer = TestRenderer.create(<Harness />); });
    const movie = () => renderer.root.findByType('MotionWorkbench');
    expect(movie().props).toMatchObject({ sessionId: 's', projectPath: '/work/movie', visible: true });
    act(() => movie().props.onProjectTitleChange('Paws 宣传片'));
    const tab = () => renderer.root.findByProps({ testID: 'workspace-tab:/work/movie/mh.json' });
    expect(tab().findAllByType('WorkspaceButton')[0].props.label).toBe('Paws 宣传片 · motionWorkbench.title');
    expect(renderer.root.findAllByProps({ testID: 'workspace-save' })).toHaveLength(0);
    await act(async () => renderer.root.findByProps({ label: 'fileWorkspace.code' }).props.onPress());
    expect(state.prepareMotionClose).toHaveBeenCalledOnce();
    expect(renderer.root.findAllByType('MotionWorkbench')).toHaveLength(0);
    expect(tab().findAllByType('WorkspaceButton')[0].props.label).toBe('mh.json');
    await act(async () => controller.refresh('/work/movie/mh.json'));
    expect(renderer.root.findAllByType('MotionWorkbench')).toHaveLength(0);
    await act(async () => renderer.root.findByProps({ testID: 'workspace-open-motion' }).props.onPress());
    expect(movie().props.visible).toBe(true);
    act(() => renderer.unmount());
});
it('keeps the first movie and its unsaved editor input when another movie cannot be opened', async () => {
    await controller.open('one/mh.json');
    let renderer: any;
    await act(async () => { renderer = TestRenderer.create(<Harness />); });
    state.prepareMotionClose.mockResolvedValue(false);
    await act(async () => controller.open('two/mh.json'));
    expect(renderer.root.findByType('MotionWorkbench').props).toMatchObject({ projectPath: '/work/one', visible: true });
    expect(controller.getSnapshot().active).toBe('/work/one/mh.json');
    expect(state.alert).toHaveBeenCalledWith('motionWorkbench.title', 'motionWorkbench.closeBlocked');
    expect(renderer.root.findByType('MotionWorkbench').props.visible).toBe(true);
    act(() => renderer.unmount());
});
it('reopens an active configuration in the editor on an explicit library request, once and only for its owner', async () => {
    await controller.open('movie/mh.json');
    let renderer: any;
    await act(async () => { renderer = TestRenderer.create(<Harness />); });
    await act(async () => renderer.root.findByProps({ label: 'fileWorkspace.code' }).props.onPress());
    const request = { id: 1, sessionId: 'another-session', path: '/work/movie/mh.json' };
    await act(async () => renderer.update(<Harness motionRequest={request} />));
    expect(renderer.root.findAllByType('MotionWorkbench')).toHaveLength(0);
    request.sessionId = 's';
    await act(async () => renderer.update(<Harness motionRequest={{ ...request }} />));
    expect(renderer.root.findByType('MotionWorkbench').props.visible).toBe(true);
    await act(async () => renderer.root.findByProps({ label: 'fileWorkspace.code' }).props.onPress());
    expect(renderer.root.findAllByType('MotionWorkbench')).toHaveLength(0);
    await act(async () => renderer.update(<Harness motionRequest={{ ...request, id: 2 }} />));
    expect(renderer.root.findByType('MotionWorkbench').props.visible).toBe(true);
    act(() => renderer.unmount());
});
it.each([true, false])('does not auto-open a movie with read-only scope or unsaved configuration (readOnly: %s)', async readOnly => {
    await controller.open('movie/mh.json');
    if (!readOnly) controller.edit('/work/movie/mh.json', 'unsaved config');
    let renderer: any;
    await act(async () => { renderer = TestRenderer.create(<Harness readOnly={readOnly} />); });
    expect(renderer.root.findAllByType('MotionWorkbench')).toHaveLength(0);
    act(() => renderer.unmount());
});
it('opens a positioned configuration reference in code without automatically starting the editor', async () => {
    await controller.open('movie/mh.json');
    const locationRequest = { path: '/work/movie/mh.json', line: 3, column: 2 };
    let renderer: any;
    await act(async () => { renderer = TestRenderer.create(<Harness locationRequest={locationRequest} />); });
    expect(renderer.root.findAllByType('MotionWorkbench')).toHaveLength(0);
    expect(renderer.root.findByType('CodeEditor').props.location).toEqual(locationRequest);
    act(() => renderer.unmount());
});
it('shows an image preview with refresh and original download, without a code editor or save action', async () => {
    const media = { bytes: Uint8Array.from([255, 216, 0, 255, 217]), mime: 'image/jpeg' };
    controller = new FileWorkspaceController({ root: '/work', read: async () => ({ content: '', hash: 'image-hash', media }), write: vi.fn() });
    await controller.open('画面-0000.jpg');
    let renderer: any;
    act(() => { renderer = TestRenderer.create(<Harness />); });
    expect(renderer.root.findByType('WorkspaceMediaPreview').props).toMatchObject({ media, name: '画面-0000.jpg' });
    expect(renderer.root.findAllByType('CodeEditor')).toHaveLength(0);
    expect(renderer.root.findAllByProps({ label: 'fileWorkspace.code' })).toHaveLength(0);
    expect(renderer.root.findByProps({ label: 'fileWorkspace.preview' }).props.selected).toBe(true);
    expect(renderer.root.findByProps({ testID: 'workspace-save' }).props.disabled).toBe(true);
    expect(renderer.root.findByProps({ label: 'fileWorkspace.download' }).props.disabled).toBe(false);
    expect(renderer.root.findByProps({ label: 'fileWorkspace.refresh' }).props.disabled).toBe(false);
    act(() => renderer.unmount());
});
it.each(['参考拆解', 'folder.md', 'folder.mp4'])('opens directory %s as a browsable list with file-only actions unavailable', async (name) => {
    const entries = [{ name: '中文 文件.md', type: 'file' as const }, { name: '子目录', type: 'directory' as const }];
    controller = new FileWorkspaceController({ root: '/work', read: async () => ({ content: '', hash: '', directory: entries }), write: vi.fn() });
    await controller.open(name);
    let renderer: any;
    act(() => { renderer = TestRenderer.create(<Harness />); });
    const directory = renderer.root.findByType('WorkspaceDirectoryPreview');
    expect(directory.props).toMatchObject({ path: '/work/' + name, entries });
    act(() => directory.props.onOpen('/work/' + name + '/中文 文件.md'));
    expect(openReference).toHaveBeenCalledExactlyOnceWith('/work/' + name + '/中文 文件.md');
    expect(renderer.root.findAllByType('CodeEditor')).toHaveLength(0);
    expect(renderer.root.findAllByType('MarkdownView')).toHaveLength(0);
    expect(renderer.root.findAllByProps({ testID: 'workspace-history-open' })).toHaveLength(0);
    expect(renderer.root.findByProps({ testID: 'workspace-save' }).props.disabled).toBe(true);
    expect(renderer.root.findByProps({ label: 'fileWorkspace.download' }).props.disabled).toBe(true);
    expect(renderer.root.findByProps({ label: 'fileWorkspace.mention' }).props.disabled).toBe(true);
    expect(renderer.root.findByProps({ label: 'fileWorkspace.refresh' }).props.disabled).toBe(false);
    act(() => renderer.unmount());
});
it('shows and protects a cached draft when its original file has become a directory', async () => {
    controller = new FileWorkspaceController({ root: '/work', read: async () => ({ content: '', hash: '', directory: [] }), write: vi.fn() });
    await controller.open('old.md'); controller.restoreDraft('/work/old.md', { draft: 'Only unsaved copy', hash: 'old' });
    let renderer: any;
    act(() => { renderer = TestRenderer.create(<Harness />); });
    expect(JSON.stringify(renderer.toJSON())).toContain('Only unsaved copy');
    expect(JSON.stringify(renderer.toJSON())).toContain('fileWorkspace.directoryDraftKept');
    expect(renderer.root.findByProps({ label: 'fileWorkspace.download' }).props.disabled).toBe(false);
    act(() => renderer.root.findByType('TabMenu').props.onAction(['/work/old.md']));
    expect(state.alert).toHaveBeenCalledOnce();
    expect(state.alert.mock.calls[0][2].map((action: any) => action.text)).not.toContain('fileWorkspace.save');
    expect(controller.exportDrafts()['/work/old.md'].draft).toBe('Only unsaved copy');
    act(() => renderer.unmount());
});
it('opens actions on the clicked tab without switching the active document', () => {
    let renderer: any;
    act(() => { renderer = TestRenderer.create(<Harness />); });
    act(() => renderer.root.findByProps({ testID: 'workspace-tab:/work/b.md' }).props.onContextMenu({ preventDefault() {}, stopPropagation() {}, clientX: 20, clientY: 30, currentTarget: null }));
    expect(renderer.root.findByType('TabMenu').props.anchor).toMatchObject({ path: '/work/b.md', x: 20, y: 30 });
    expect(controller.getSnapshot().active).toBe('/work/c.md');
    act(() => renderer.root.findByType('TabMenu').props.onAction(['/work/a.md']));
    expect(controller.getSnapshot().tabs).toEqual(['/work/b.md', '/work/c.md']);
    act(() => renderer.unmount());
});
it.each([false, true])('only opts live file previews into local navigation (archive: %s)', (readOnly) => {
    let renderer: any;
    act(() => { renderer = TestRenderer.create(<Harness readOnly={readOnly} />); });
    const preview = renderer.root.findByType('MarkdownView');
    expect(preview.props.readOnly).toBe(true);
    expect(preview.props.fileLinks).toBe(!readOnly);
    act(() => renderer.unmount());
});
it('keeps the entire group on cancel and saves before closing when requested', async () => {
    controller.edit('/work/b.md', '# Draft');
    let renderer: any;
    act(() => { renderer = TestRenderer.create(<Harness />); });
    act(() => renderer.root.findByType('TabMenu').props.onAction(controller.getSnapshot().tabs));
    expect(controller.getSnapshot().tabs).toHaveLength(3);
    const buttons = state.alert.mock.calls[0][2];
    expect(buttons.find((button: any) => button.style === 'cancel')).toBeDefined();
    await act(async () => { await buttons.find((button: any) => button.text === 'fileWorkspace.save').onPress(); });
    expect(controller.getSnapshot().tabs).toEqual([]);
    act(() => renderer.unmount());
});
it('discards a group only after the explicit destructive action', () => {
    controller.edit('/work/b.md', '# Draft');
    let renderer: any;
    act(() => { renderer = TestRenderer.create(<Harness />); });
    act(() => renderer.root.findByType('TabMenu').props.onAction(controller.getSnapshot().tabs));
    expect(controller.getSnapshot().tabs).toHaveLength(3);
    act(() => state.alert.mock.calls[0][2].find((button: any) => button.style === 'destructive').onPress());
    expect(controller.getSnapshot().tabs).toEqual([]);
    act(() => renderer.unmount());
});
it('keeps one full-width themed reading background when maximized and supports reduced transparency', () => {
    let renderer: any;
    act(() => { renderer = TestRenderer.create(<Harness />); });
    const surface = () => renderer.root.findByProps({ testID: 'file-workspace' }).props.style;
    expect(surface().backgroundColor).toBe(theme.colors.desktopSkin.readingWide);
    const headers = () => renderer.root.findAll((node: any) => node.type === 'View' && (node.props.style?.minHeight === 46 || node.props.style?.flexWrap === 'wrap'));
    expect(headers()).toHaveLength(2);
    expect(headers().map((node: any) => node.props.style.backgroundColor)).toEqual(['transparent', 'transparent']);
    maximized = true;
    act(() => renderer.update(<Harness />));
    expect(surface().backgroundColor).toBe(theme.colors.desktopSkin.readingWide);
    expect(surface().paddingTop ?? 0).toBe(0);
    expect(surface().maxWidth).toBeUndefined();
    state.reduced = true;
    act(() => renderer.update(<Harness />));
    expect(surface().backgroundColor).toBe(theme.colors.desktopSkin.readingSolid);
    state.skin = 'default';
    act(() => renderer.update(<Harness />));
    expect(surface().backgroundColor).toBe(theme.colors.surface);
    expect(headers().map((node: any) => node.props.style.backgroundColor)).toEqual([theme.colors.surface, theme.colors.surface]);
    act(() => renderer.unmount());
});
it('keeps the file tree toggle available after collapsing it and in full-screen mode', () => {
    let renderer: any;
    act(() => { renderer = TestRenderer.create(<Harness />); });
    const button = () => renderer.root.findByProps({ testID: 'workspace-toggle-file-tree' });
    expect(button().props.label).toBe('fileWorkspace.hideFileTree');
    act(() => button().props.onPress());
    expect(toggleTree).toHaveBeenCalledTimes(1);
    expanded = false; maximized = true;
    act(() => renderer.update(<Harness />));
    expect(button().props.label).toBe('fileWorkspace.showFileTree');
    act(() => button().props.onPress());
    expect(toggleTree).toHaveBeenCalledTimes(2);
    act(() => renderer.unmount());
});

it('keeps the resize cue visible through a captured drag and clears cancelled gestures', () => {
    const setChatWidth = vi.fn();
    let renderer: any;
    act(() => { renderer = TestRenderer.create(<FileWorkspaceContext.Provider value={{ setChatWidth } as any}><FileWorkspaceResizeHandle width={800} maximumWidth={1200} /></FileWorkspaceContext.Provider>); });
    const handle = () => renderer.root.findByProps({ role: 'separator' });
    const cue = () => handle().findByProps({ 'aria-hidden': true }).props.style;
    expect(cue().opacity).toBe(0);
    act(() => handle().props.onFocus());
    expect(cue()).toMatchObject({ opacity: 1, background: theme.colors.textLink });
    act(() => handle().props.onBlur());
    act(() => handle().props.onPointerEnter());
    expect(cue()).toMatchObject({ opacity: 1, background: theme.colors.divider });
    const setPointerCapture = vi.fn();
    act(() => handle().props.onPointerDown({ preventDefault() {}, clientX: 700, pointerId: 1, currentTarget: { setPointerCapture, previousElementSibling: { getBoundingClientRect: () => ({ width: 700 }) } } }));
    act(() => handle().props.onPointerLeave());
    expect(cue()).toMatchObject({ opacity: 1, background: theme.colors.textLink });
    act(() => handle().props.onPointerMove({ clientX: 750, pointerId: 1 }));
    expect(setPointerCapture).toHaveBeenCalledWith(1);
    expect(setChatWidth).toHaveBeenLastCalledWith(750);
    act(() => handle().props.onPointerCancel());
    expect(cue().opacity).toBe(0);
    setChatWidth.mockClear();
    act(() => handle().props.onPointerMove({ clientX: 900, pointerId: 1 }));
    expect(setChatWidth).not.toHaveBeenCalled();
    act(() => handle().props.onKeyDown({ key: 'ArrowRight', preventDefault() {} }));
    expect(setChatWidth).toHaveBeenLastCalledWith(816);
    act(() => handle().props.onKeyDown({ key: 'End', preventDefault() {} }));
    expect(setChatWidth).toHaveBeenLastCalledWith(1200);
    act(() => renderer.unmount());
});

it('lets a companion workspace resize independently of the saved file split', () => {
    const setChatWidth = vi.fn(), onWidthChange = vi.fn();
    let renderer: any;
    act(() => { renderer = TestRenderer.create(<FileWorkspaceContext.Provider value={{ setChatWidth } as any}><FileWorkspaceResizeHandle width={430} maximumWidth={614} onWidthChange={onWidthChange} /></FileWorkspaceContext.Provider>); });
    act(() => renderer.root.findByProps({ role: 'separator' }).props.onKeyDown({ key: 'ArrowRight', preventDefault() {} }));
    expect(onWidthChange).toHaveBeenCalledExactlyOnceWith(446);
    expect(setChatWidth).not.toHaveBeenCalled();
    act(() => renderer.unmount());
});

it('binds Markdown annotations to the saved file and disables them for unsaved content', () => {
    let renderer: any;
    act(() => { renderer = TestRenderer.create(<Harness />); });
    const annotation = () => renderer.root.findByType(AnnotatableFile);
    expect(annotation().props).toMatchObject({ sessionId: 's', file: { path: '/work/c.md', hash: 'base' } });
    act(() => controller.edit('/work/c.md', '# Unsaved'));
    expect(annotation().props.file).toBeNull();
    expect(renderer.root.findByType('MarkdownView').props.markdown).toBe('# Unsaved');
    act(() => renderer.unmount());
});


it('suspends current-file annotations while history is open and restores them on close', () => {
    let renderer: any;
    act(() => { renderer = TestRenderer.create(<Harness />); });
    expect(renderer.root.findByType(AnnotatableFile).props.file?.hash).toBe('base');
    act(() => renderer.root.findByProps({ testID: 'workspace-history-open' }).props.onPress());
    expect(renderer.root.findByType(AnnotatableFile).props.file).toBeNull();
    expect(renderer.root.findByType('VersionHistoryPanel')).toBeDefined();
    act(() => renderer.root.findByType('VersionHistoryPanel').props.onClose());
    expect(renderer.root.findByType(AnnotatableFile).props.file?.hash).toBe('base');
    act(() => renderer.unmount());
});


it('keeps project files readable without a conversation and enables annotations only after one is selected', () => {
    let renderer: any;
    act(() => { renderer = TestRenderer.create(<Harness sessionId="" readOnly />); });
    expect(renderer.root.findByType('MarkdownView').props.markdown).toBe('# Base');
    expect(renderer.root.findByType(AnnotatableFile).props.file).toBeNull();
    for (const component of [FileAnnotationControls, FileAnnotationPanel, FileAnnotationHint]) expect(renderer.root.findAllByType(component)).toHaveLength(0);
    expect(renderer.root.findByProps({ testID: 'workspace-save' }).props.disabled).toBe(true);
    act(() => renderer.update(<Harness sessionId="selected-conversation" readOnly />));
    expect(renderer.root.findByType(AnnotatableFile).props).toMatchObject({ sessionId: 'selected-conversation', file: { path: '/work/c.md', hash: 'base' } });
    expect(renderer.root.findAllByType(FileAnnotationControls)).toHaveLength(1);
    expect(renderer.root.findByProps({ testID: 'workspace-save' }).props.disabled).toBe(true);
    act(() => renderer.unmount());
});

it('inherits the project reading surface without stacking another translucent layer', () => {
    let renderer: any;
    act(() => { renderer = TestRenderer.create(<Harness readingSurface="inherited" />); });
    expect(renderer.root.findByProps({ testID: 'file-workspace' }).props.style.backgroundColor).toBe('transparent');
    state.reduced = true;
    act(() => renderer.update(<Harness readingSurface="inherited" />));
    expect(renderer.root.findByProps({ testID: 'file-workspace' }).props.style.backgroundColor).toBe('transparent');
    act(() => renderer.update(<Harness readingSurface="compact" />));
    expect(renderer.root.findByProps({ testID: 'file-workspace' }).props.style.backgroundColor).toBe(theme.colors.desktopSkin.readingSolid);
    act(() => renderer.unmount());
});

it('keeps an external desktop tab read-only with save and history unavailable', async () => {
    controller = new FileWorkspaceController({ root: '/work', allowExternalReadOnly: true,
        read: async () => ({ content: '# Skill', hash: 'h' }), write: vi.fn(),
    });
    await controller.open('/skills/SKILL.md');
    let renderer: any;
    act(() => { renderer = TestRenderer.create(<Harness />); });
    expect(renderer.root.findByProps({ testID: 'workspace-save' }).props.disabled).toBe(true);
    expect(renderer.root.findAllByProps({ testID: 'workspace-history-open' })).toHaveLength(0);
    await act(async () => renderer.root.findByProps({ label: 'fileWorkspace.code' }).props.onPress());
    expect(renderer.root.findByType('CodeEditor').props.readOnly).toBe(true);
    act(() => renderer.unmount());
});

it('opens positioned references in code mode and forwards line/column to the editor', async () => {
    const locationRequest = { path: '/work/c.md', line: 2, column: 3 };
    let r: any; await act(async () => { r = TestRenderer.create(<Harness locationRequest={locationRequest} />); });
    expect(r.root.findByType('CodeEditor').props.location).toEqual(locationRequest);
    expect(r.root.findAllByType('MarkdownView')).toHaveLength(0);
    act(() => r.unmount());
});

it('shows fileWorkspace.saving on the save button and footer while a save is in flight', async () => {
    let finishSave!: (result: { hash: string }) => void;
    controller = new FileWorkspaceController({
        root: '/work',
        read: async () => ({ content: '# Base', hash: 'base' }),
        write: () => new Promise<{ hash: string }>(resolve => { finishSave = resolve; }),
    });
    await controller.open('a.md');
    controller.edit('/work/a.md', '# Edited');
    let renderer: any;
    await act(async () => { renderer = TestRenderer.create(<Harness />); });
    expect(renderer.root.findByProps({ testID: 'workspace-save' }).props.label).toBe('fileWorkspace.save');

    let savePromise!: Promise<unknown>;
    await act(async () => {
        savePromise = controller.save('/work/a.md');
    });
    expect(renderer.root.findByProps({ testID: 'workspace-save' }).props.label).toBe('fileWorkspace.saving');
    expect(renderer.root.findByProps({ testID: 'workspace-save' }).props.disabled).toBe(true);
    const allTexts = renderer.root.findAllByType('Text').map((n: any) => [n.props.children].flat().join('')).join(' ');
    expect(allTexts).toContain('fileWorkspace.saving');
    expect(allTexts).not.toContain('common.loading');

    await act(async () => {
        finishSave({ hash: 'saved-2' });
        await savePromise;
    });
    expect(renderer.root.findByProps({ testID: 'workspace-save' }).props.label).toBe('fileWorkspace.save');
    act(() => renderer.unmount());
});
