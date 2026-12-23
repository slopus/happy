// @vitest-environment jsdom
import * as React from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Session } from '@/sync/storageTypes';
import { findPaneByTabId, listLeaves, MAIN_SESSION_PANE_ID, MAIN_SESSION_TAB_ID } from './splitPaneTree';
import type { SplitTabDragPayload } from './splitTabDrag';

const mocks = vi.hoisted(() => ({
    accountKey: 'acct-split-test',
    sessions: {} as Record<string, Session>,
    activeDrag: null as SplitTabDragPayload | null,
    dragListeners: new Set<(payload: SplitTabDragPayload | null) => void>(),
    dropZones: new Map<string, { onZoneChange?: (z: any) => void; onDropTab: (p: SplitTabDragPayload, z: any) => void }>(),
    draggableTabs: new Map<string, { parentRootId: string; tabId: string; sourcePaneId: string; title: string }>(),
}));

vi.mock('react-native', () => ({
    Platform: { OS: 'web', select: (values: Record<string, unknown>) => values.web ?? values.default },
}));
vi.mock('react-native-unistyles', async () => {
    const { appThemes } = await import('@/themePacks');
    return { useUnistyles: () => ({ theme: appThemes.ginghamDark }) };
});
vi.mock('@/auth/accountRuntime', () => ({
    getActiveAccountKey: () => mocks.accountKey,
    accountRuntimeCurrent: () => true,
    accountStorageId: () => 'split-test-storage',
}));
vi.mock('@/text', async () => {
    const { zhHans } = await import('@/text/translations/zh-Hans');
    return {
        t: (key: string, params?: unknown) => {
            const value = key.split('.').reduce((acc: any, part) => acc[part], zhHans);
            return typeof value === 'function' ? value(params) : value;
        },
    };
});
vi.mock('@/sync/storage', () => ({
    storage: {
        getState: () => ({
            sessions: mocks.sessions,
            sessionMessages: {},
            settings: {},
            localSettings: { sessionDiscussionModes: {} },
            updateSessionDraft: vi.fn(),
        }),
    },
    useAllSessions: () => Object.values(mocks.sessions),
    useLocalSetting: () => ({}),
    useMachine: () => ({ id: 'm-1', active: true, metadata: { cliAvailability: { claude: true, codex: true } } }),
    useSetting: (key: string) => key === 'agentDefaultOverrides' ? {} : ({ 'm-1': ['claude', 'codex'] }),
}));
vi.mock('@/sync/sync', () => ({
    sync: {
        jumpToLatestMessages: vi.fn(),
        ensureMessagesLoaded: vi.fn(),
        refreshSessions: vi.fn(),
        hasPendingOutboxLocalId: () => false,
    },
}));
vi.mock('@/sync/persistence', () => ({ flushSessionDraftsStorage: vi.fn(async () => {}) }));
vi.mock('@/hooks/useCodexAccounts', () => ({
    useCodexAccounts: () => ({ loading: false, error: null, bindings: [], profiles: [], reload: vi.fn(async () => true) }),
}));
vi.mock('@/hooks/useCodexModelCatalog', () => ({
    useCodexModelCatalog: () => ({ catalog: null, loading: false, error: false, fresh: false, refresh: vi.fn() }),
}));
vi.mock('@/hooks/useClaudeModelCatalog', () => ({
    useClaudeModelCatalog: () => ({ catalog: null, loading: false, error: false, refresh: vi.fn() }),
}));
vi.mock('@/hooks/useAntigravityModelCatalog', () => ({
    useAntigravityModelCatalog: () => ({ catalog: null, loading: false, error: false, refresh: vi.fn(), ensureFresh: vi.fn() }),
}));
vi.mock('@/hooks/useMagpieModelCatalog', () => ({
    useMagpieModelCatalog: () => ({ catalog: null, loading: false, refresh: vi.fn() }),
}));
vi.mock('@/hooks/useImagePicker', () => ({
    useImagePicker: (options?: { selection?: { images: any[]; setImages: (u: any) => void } }) => {
        const images = options?.selection?.images ?? [];
        const setImages = options?.selection?.setImages ?? (() => {});
        return {
            selectedImages: images,
            pickImages: vi.fn(async () => []),
            pickMedia: vi.fn(async () => {}),
            pickPdf: vi.fn(async () => {}),
            pickAttachment: vi.fn(),
            removeImage: (id: string) => setImages((prev: any[]) => prev.filter((item) => item.id !== id)),
            clearImages: () => setImages([]),
            addImages: (next: any[]) => setImages((prev: any[]) => [...prev, ...next]),
            prepareAddImages: () => (next: any[]) => setImages((prev: any[]) => [...prev, ...next]),
        };
    },
}));
vi.mock('@/components/DesktopReadingWidth', async () => {
    const ReactModule = await import('react');
    return { DesktopReadingWidthContext: ReactModule.createContext(720) };
});
vi.mock('@/components/MessageComposer', async () => {
    const ReactModule = await import('react');
    const { DesktopReadingWidthContext } = await import('@/components/DesktopReadingWidth');
    const MessageComposer = ReactModule.forwardRef((props: any, _ref: any) => {
        const readingWidth = ReactModule.useContext(DesktopReadingWidthContext);
        return (
            <div
                data-testid="composer-input-panel"
                data-horizontal-padding={props.horizontalPadding === undefined ? '' : String(props.horizontalPadding)}
                data-compact={props.compact === undefined ? '' : String(props.compact)}
                data-max-input-height={props.maxInputHeight === undefined ? '' : String(props.maxInputHeight)}
                data-max-context-height={props.maxContextHeight === undefined ? '' : String(props.maxContextHeight)}
                data-reading-width={String(readingWidth)}
            >
                {props.contextContent}
            </div>
        );
    });
    return { MessageComposer };
});
vi.mock('@/sync/sideChatSession', async () => {
    const { resolvePortableForkAgent } = await import('@/sync/portableForkRuntime');
    return {
        resolvePortableForkAgent,
        listSessionSideChats: (sessions: Record<string, Session>, parentSessionId: string) =>
            Object.values(sessions).filter(s => s.metadata?.sideChat?.parentSessionId === parentSessionId),
        materializeSideChatSession: vi.fn(),
        reconcileSideChatTargetPermissionPolicy: vi.fn(async () => ({ ok: true, permissionMode: null, targetMetadataVersion: 1 })),
        promoteSideChatSession: vi.fn(),
        archiveSideChatSession: vi.fn(),
    };
});
vi.mock('@/sync/messageStagingQueueRuntime', () => ({
    messageStagingQueue: { getSnapshot: () => ({ messages: [], barriers: {} }) },
    stageSessionMessage: vi.fn(),
}));
vi.mock('@/components/annotations/annotationRuntime', async () => {
    const { createAnnotationDraftStore } = await import('@/components/annotations/annotationDraft');
    const { useCallback, useSyncExternalStore } = await import('react');
    let seq = 0;
    const store = createAnnotationDraftStore({ read: () => undefined, write: () => {}, newId: () => `ann-${++seq}` });
    return {
        annotationDraftStore: store,
        listAnnotationStorageSessionIds: () => [],
        useMessageAnnotations: (sessionId: string) =>
            useSyncExternalStore(store.subscribe, useCallback(() => store.getSnapshot(sessionId), [sessionId])),
    };
});
vi.mock('@/components/annotations/MessageAnnotations', () => ({
    AnnotationComposer: () => <div data-testid="annotation-composer" />,
    formatAnnotatedMessageFromSnapshot: () => ({ text: '', displayText: '', annotations: [], commit: () => {} }),
}));
vi.mock('@/components/annotations/annotationDrag', () => ({
    getActiveAnnotationDrag: () => null,
    subscribeAnnotationDragActive: () => () => {},
    registerAnnotationDropTarget: () => () => {},
}));
vi.mock('./sideChatDraftPersistence', async () => {
    const shared = await import('./sideChatDraftPersistence.shared');
    return {
        ...shared,
        loadPersistedSideChatDrafts: () => [],
        savePersistedSideChatDrafts: () => {},
        loadPersistedSideChatLayout: () => null,
        savePersistedSideChatLayout: () => {},
        flushPersistedSideChatDrafts: vi.fn(async () => {}),
        getSideChatFirstTurnReceipt: () => null,
        hasSideChatFirstTurnReceipt: () => false,
        recordSideChatFirstTurnReceipt: vi.fn(async () => {}),
        retireSideChatFirstTurnReceipt: vi.fn(async () => {}),
    };
});
vi.mock('./bringBackRuntime', () => ({ bringBackDraftStore: { add: vi.fn() } }));
vi.mock('./splitTabDrag', () => ({
    getActiveSplitTabDrag: () => mocks.activeDrag,
    subscribeSplitTabDragActive: (listener: (p: SplitTabDragPayload | null) => void) => {
        mocks.dragListeners.add(listener);
        return () => { mocks.dragListeners.delete(listener); };
    },
    registerDraggableSplitTab: (_el: HTMLElement | null, args: any) => {
        mocks.draggableTabs.set(args.tabId, {
            parentRootId: args.parentRootId,
            tabId: args.tabId,
            sourcePaneId: args.sourcePaneId,
            title: args.title,
        });
        return () => { mocks.draggableTabs.delete(args.tabId); };
    },
    registerSplitPaneDropZone: (_el: HTMLElement | null, args: any) => {
        mocks.dropZones.set(args.paneId, {
            onZoneChange: args.onZoneChange,
            onDropTab: args.onDropTab,
        });
        return () => { mocks.dropZones.delete(args.paneId); };
    },
}));

import { SideChatSplitStage } from './SideChatWorkspace.web';
import { resetSplitStripPreferencesForTest } from './splitStripLayout.web';
import { useSideChatWorkspaceStore } from './useSideChatWorkspaceStore';
import type { MainPaneBodyRect } from './SideChatWorkspace';

function makeSession(id: string, parentSessionId?: string): Session {
    return {
        id,
        seq: 1,
        createdAt: 1000,
        updatedAt: 1000,
        active: true,
        activeAt: 1000,
        metadata: {
            path: '/repo',
            host: 'mac',
            machineId: 'm-1',
            flavor: 'claude',
            summary: { text: parentSessionId ? `Side ${id}` : 'Main Chat', updatedAt: 1000 },
            ...(parentSessionId ? { sideChat: { version: 1 as const, parentSessionId } } : {}),
        },
        metadataVersion: 1,
        agentState: null,
        agentStateVersion: 1,
        thinking: false,
        thinkingAt: 0,
        presence: 'online',
    };
}

let root: Root;
let mount: HTMLDivElement;

beforeEach(() => {
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    mount = document.createElement('div');
    document.body.append(mount);
    root = createRoot(mount);
    resetSplitStripPreferencesForTest({ mode: 'grid' });
    useSideChatWorkspaceStore.getState().resetForTest();
    mocks.sessions = {
        'parent-1': makeSession('parent-1'),
        'side-live-1': makeSession('side-live-1', 'parent-1'),
    };
    mocks.activeDrag = null;
    mocks.dragListeners.clear();
    mocks.dropZones.clear();
    mocks.draggableTabs.clear();
});

afterEach(() => {
    act(() => root.unmount());
    mount.remove();
});

describe('SideChatSplitStage (Full-stage Orca horizontal & vertical free split)', () => {
    it('supports horizontal + vertical split buttons, 4-edge tab drag onto Main Chat, divider dragging, and zero-remount live session movement', () => {
        let mountCount = 0;
        let unmountCount = 0;
        function ProbeSession({ id }: { id: string }) {
            React.useEffect(() => {
                mountCount += 1;
                return () => { unmountCount += 1; };
            }, []);
            return <div data-testid={`live-probe-${id}`}>live:{id}</div>;
        }

        const reportedMainRects: MainPaneBodyRect[] = [];
        const onCollapse = vi.fn();

        act(() => root.render(
            <SideChatSplitStage
                parentRootSessionId="parent-1"
                parentExecutionSessionId="parent-1"
                parentConversationSessionIds={['parent-1']}
                parentSession={mocks.sessions['parent-1']}
                active
                canShowFilePanel
                onOpenFiles={vi.fn()}
                onOpenCapabilities={vi.fn()}
                renderEmbeddedSession={(id) => <ProbeSession id={id} />}
                onTransferAnnotationsToTarget={vi.fn(async () => true)}
                stageWidth={1200}
                stageHeight={800}
                paneSurfaceColor="rgba(18, 24, 33, 0.72)"
                onMainPaneRectChange={rect => reportedMainRects.push(rect)}
                renderFilesPane={(mode) => <div data-testid={`files-pane-${mode}`}>files:{mode}</div>}
                renderCapabilitiesPane={() => <div data-testid="capabilities-pane">caps</div>}
                onCollapseSplit={onCollapse}
            />,
        ));

        // 1. Default state: horizontal split (Main on left, Side live-1 on right) with visible horizontal divider
        expect(document.querySelector('[data-testid=sidechat-split-stage]')).not.toBeNull();
        expect(document.querySelector('[data-testid=live-probe-side-live-1]')).not.toBeNull();
        expect(mountCount).toBe(1);
        expect(unmountCount).toBe(0);

        const initialMainRect = reportedMainRects.at(-1)!;
        expect(initialMainRect.visible).toBe(true);
        expect(initialMainRect.x).toBe(0);
        expect(initialMainRect.width).toBeGreaterThan(500);
        expect(initialMainRect.height).toBe(800 - 48);

        const hDivider = document.querySelector('[data-direction=horizontal]') as HTMLDivElement;
        expect(hDivider).not.toBeNull();
        expect(hDivider.style.cursor).toBe('col-resize');

        // 2. Drag the horizontal divider -> Main Chat width updates live, double-click resets to 50/50
        const downEv = new MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: 620 });
        Object.defineProperty(downEv, 'pointerId', { value: 1 });
        Object.defineProperty(downEv, 'pointerType', { value: 'mouse' });
        hDivider.setPointerCapture = vi.fn();
        hDivider.hasPointerCapture = () => true;
        hDivider.releasePointerCapture = vi.fn();
        act(() => { hDivider.dispatchEvent(downEv); });
        const moveEv = new MouseEvent('pointermove', { bubbles: true, clientX: 500 });
        Object.defineProperty(moveEv, 'pointerId', { value: 1 });
        act(() => { hDivider.dispatchEvent(moveEv); });
        const upEv = new MouseEvent('pointerup', { bubbles: true, clientX: 500 });
        Object.defineProperty(upEv, 'pointerId', { value: 1 });
        act(() => { hDivider.dispatchEvent(upEv); });
        expect(reportedMainRects.at(-1)!.width).toBeLessThan(initialMainRect.width);

        // 3. Drag the live Side Chat tab onto the BOTTOM edge of Main Chat -> converts to TOP/BOTTOM (上下分屏) WITHOUT UNMOUNTING live session!
        const sideTabMeta = mocks.draggableTabs.get('sc-session-side-live-1')!;
        expect(sideTabMeta).toBeDefined();
        act(() => {
            mocks.activeDrag = { type: 'paws-split-tab-drag', ...sideTabMeta };
            for (const l of mocks.dragListeners) l(mocks.activeDrag);
        });
        const mainDropZone = mocks.dropZones.get(MAIN_SESSION_PANE_ID)!;
        expect(mainDropZone).toBeDefined();
        act(() => {
            mainDropZone.onZoneChange?.('bottom');
        });
        expect(document.querySelector(`[data-testid=split-pane-drop-preview-${MAIN_SESSION_PANE_ID}-bottom]`)).not.toBeNull();
        act(() => {
            mainDropZone.onDropTab(mocks.activeDrag!, 'bottom');
            mocks.activeDrag = null;
            for (const l of mocks.dragListeners) l(null);
        });

        // Main Chat is now TOP half, live Side Chat is BOTTOM half, vertical divider is row-resize, and ProbeSession NEVER unmounted!
        const vDivider = document.querySelector('[data-direction=vertical]') as HTMLDivElement;
        expect(vDivider).not.toBeNull();
        expect(vDivider.style.cursor).toBe('row-resize');
        const topMainRect = reportedMainRects.at(-1)!;
        expect(topMainRect.visible).toBe(true);
        expect(topMainRect.width).toBe(1200);
        expect(topMainRect.height).toBeLessThan(400);
        expect(mountCount).toBe(1);
        expect(unmountCount).toBe(0);

        const bottomId = mocks.draggableTabs.get('sc-session-side-live-1')!.sourcePaneId;
        const bottomClose = document.querySelector<HTMLButtonElement>(`[data-split-close-pane="${bottomId}"]`)!;
        expect(bottomClose.title).toBe('关闭窗格');
        expect(document.querySelector(`[data-split-close-pane="${MAIN_SESSION_PANE_ID}"]`)).toBeNull();

        // 4. Click "左右分屏" button on the Main Chat pane -> directly opens a ready-to-type 3rd Side Chat split pane (1 step, no launcher detour), then open Files via '+' menu!
        const splitHBtn = document.querySelector(`[data-testid=split-pane-horizontal-${MAIN_SESSION_PANE_ID}]`) as HTMLButtonElement;
        act(() => { splitHBtn.click(); });
        expect(document.querySelectorAll('[data-testid^=split-pane-chrome-]')).toHaveLength(3);
        const createdDraftPaneId = useSideChatWorkspaceStore.getState().workspaces['parent-1'].focusedPaneId;
        const addBtn = document.querySelector(`[data-testid=split-pane-add-${createdDraftPaneId}]`) as HTMLButtonElement;
        act(() => { addBtn.click(); });
        expect(document.querySelector(`[data-testid=split-pane-add-menu-${createdDraftPaneId}]`)).not.toBeNull();
        act(() => { (document.querySelector(`[data-testid=split-pane-add-files-${createdDraftPaneId}]`) as HTMLButtonElement).click(); });
        expect(document.querySelector('[data-testid=files-pane-allFiles]')).not.toBeNull();
        expect(mountCount).toBe(1);
        expect(unmountCount).toBe(0);

        // 5. Maximize a non-main pane hides Main Chat cleanly; restoring brings it back; Collapse calls onCollapseSplit
        const sidePaneId = mocks.draggableTabs.get('sc-session-side-live-1')!.sourcePaneId;
        act(() => { (document.querySelector(`[data-testid=split-pane-maximize-${sidePaneId}]`) as HTMLButtonElement).click(); });
        expect(reportedMainRects.at(-1)!.visible).toBe(false);
        act(() => { (document.querySelector(`[data-testid=split-pane-maximize-${sidePaneId}]`) as HTMLButtonElement).click(); });
        expect(reportedMainRects.at(-1)!.visible).toBe(true);

        // Main tab itself is registered draggable (so Main Chat can be rearranged freely too)
        expect(mocks.draggableTabs.get(MAIN_SESSION_TAB_ID)).toBeDefined();
        act(() => { (document.querySelector('[data-testid=sidechat-collapse-split]') as HTMLButtonElement).click(); });
        expect(onCollapse).toHaveBeenCalledTimes(1);

        // Closing a side pane merges its real panels (Files) into the neighbor while pruning untouched empty drafts.
        const workspace = () => useSideChatWorkspaceStore.getState().workspaces['parent-1'];
        const liveAndFilesTabs = workspace().tabs.filter(tab => tab.kind !== 'sidechat-draft');
        act(() => { document.querySelector<HTMLButtonElement>(`[data-split-close-pane="${createdDraftPaneId}"]`)!.click(); });
        expect(listLeaves(workspace().layout)).toHaveLength(2);
        expect(workspace().tabs).toEqual(liveAndFilesTabs);
        expect(workspace().focusedPaneId).toBe(sidePaneId);
        expect(workspace().activeTabId).toBe('sc-session-side-live-1');
        expect(findPaneByTabId(workspace().layout, 'sc-session-side-live-1')?.tabIds).toHaveLength(2);
        expect(unmountCount).toBe(0);
        expect(onCollapse).toHaveBeenCalledTimes(1);
        act(() => { document.querySelector<HTMLButtonElement>(`[data-testid="split-pane-maximize-${sidePaneId}"]`)!.click(); });
        act(() => { document.querySelector<HTMLButtonElement>(`[data-split-close-pane="${sidePaneId}"]`)!.click(); });
        expect(onCollapse).toHaveBeenCalledTimes(2);
        expect(workspace().maximizedPaneId).toBeNull();
        expect(workspace().tabs).toEqual(liveAndFilesTabs);
    });

    it('closes a bottom pane directly and restores its unsent draft on reopen', () => {
        const id = 'parent-bottom';
        mocks.sessions = { [id]: makeSession(id) };
        const store = useSideChatWorkspaceStore.getState();
        store.syncPersistedSideChats(id, [], '打开面板');
        const draft = store.ensureDefaultSidePane(id, { agent: 'codex', title: '侧聊' }, { direction: 'vertical' })!;
        store.updateDraft(id, draft.id, { draftText: 'unsent' });
        function Host() {
            const [open, setOpen] = React.useState(true);
            return <>
                {!open && <button onClick={() => setOpen(true)}>恢复</button>}
                <SideChatSplitStage
                    parentRootSessionId={id} parentExecutionSessionId={id} parentConversationSessionIds={[id]}
                    parentSession={mocks.sessions[id]} visible={open} active={open} fuseMainHeader
                    canShowFilePanel onOpenFiles={vi.fn()} onOpenCapabilities={vi.fn()}
                    renderEmbeddedSession={() => null} onTransferAnnotationsToTarget={vi.fn(async () => true)}
                    stageWidth={1200} stageHeight={800} onMainPaneRectChange={vi.fn()}
                    onCollapseSplit={() => setOpen(false)}
                />
            </>;
        }
        act(() => root.render(<Host />));
        expect(mount.querySelector('[data-direction="vertical"]')).not.toBeNull();
        act(() => { mount.querySelector<HTMLButtonElement>('[data-split-close-pane]')!.click(); });
        expect(mount.querySelector('[data-direction="vertical"]')).toBeNull();
        act(() => { mount.querySelector('button')!.click(); });
        expect(mount.querySelector('[data-direction="vertical"]')).not.toBeNull();
        expect(useSideChatWorkspaceStore.getState().workspaces[id].tabs).toMatchObject([{ id: draft.id, draftText: 'unsent' }]);
    });

    it('keeps open side sessions mounted across maximize and collapse, stamps logical pane IDs, restores keyboard focus on close, and keeps drop preview aligned at max leaves (V3R1-P1-4, V3R1-P2-4/7/11/12)', async () => {
        let mountCount = 0;
        let unmountCount = 0;
        const activeHistory: boolean[] = [];
        function ProbeSession({ id, active }: { id: string; active: boolean }) {
            activeHistory.push(active);
            React.useEffect(() => {
                mountCount += 1;
                return () => { unmountCount += 1; };
            }, []);
            return <div data-testid={`live-probe-${id}`} data-active={String(active)}>live:{id}</div>;
        }

        const reportedMainRects: MainPaneBodyRect[] = [];
        const renderStage = (visible = true) => (
            <SideChatSplitStage
                parentRootSessionId="parent-1"
                parentExecutionSessionId="parent-1"
                parentConversationSessionIds={['parent-1']}
                parentSession={mocks.sessions['parent-1']}
                visible={visible}
                active={visible}
                canShowFilePanel
                onOpenFiles={vi.fn()}
                onOpenCapabilities={vi.fn()}
                renderEmbeddedSession={(id, opts) => <ProbeSession id={id} active={opts?.active ?? true} />}
                onTransferAnnotationsToTarget={vi.fn(async () => true)}
                stageWidth={1200}
                stageHeight={800}
                onMainPaneRectChange={rect => reportedMainRects.push(rect)}
                onCollapseSplit={vi.fn()}
            />
        );

        act(() => root.render(renderStage(true)));
        expect(mountCount).toBe(1);
        expect(unmountCount).toBe(0);
        expect(reportedMainRects.at(-1)?.paneId).toBe(MAIN_SESSION_PANE_ID);

        // Logical stage + pane IDs match between pane chrome header and sibling body (V3R1-P1-4, V3R1-P2-8)
        const sideBody = document.querySelector('[data-testid=sidechat-workspace]') as HTMLDivElement;
        const sidePaneId = sideBody.getAttribute('data-split-pane')!;
        const sideChrome = document.querySelector(`[data-testid=split-pane-chrome-${sidePaneId}]`) as HTMLDivElement;
        expect(sideBody.getAttribute('data-split-stage')).toBe('parent-1');
        expect(sideChrome.getAttribute('data-split-stage')).toBe('parent-1');
        expect(sideChrome.getAttribute('data-split-pane')).toBe(sidePaneId);

        // Maximizing Main hides side session via display:none + active=false WITHOUT unmounting it (V3R1-P2-4)
        act(() => { (document.querySelector(`[data-testid=split-pane-maximize-${MAIN_SESSION_PANE_ID}]`) as HTMLButtonElement).click(); });
        expect(mountCount).toBe(1);
        expect(unmountCount).toBe(0);
        expect(sideBody.style.display).toBe('none');
        expect(activeHistory.at(-1)).toBe(false);

        // Restoring Main makes side session visible and active again without remount
        act(() => { (document.querySelector(`[data-testid=split-pane-maximize-${MAIN_SESSION_PANE_ID}]`) as HTMLButtonElement).click(); });
        expect(sideBody.style.display).toBe('flex');
        expect(activeHistory.at(-1)).toBe(true);

        // Collapsing the split stage (`visible={false}`) keeps live session mounted hidden without unmounting (V3R1-P2-4)
        act(() => root.render(renderStage(false)));
        expect(mountCount).toBe(1);
        expect(unmountCount).toBe(0);
        expect(activeHistory.at(-1)).toBe(false);
        act(() => root.render(renderStage(true)));
        expect(mountCount).toBe(1);
        expect(unmountCount).toBe(0);
        expect(activeHistory.at(-1)).toBe(true);

        // Keyboard-closing an active tab restores DOM focus to the surviving tab instead of document.body (V3R1-P2-12)
        const store = useSideChatWorkspaceStore.getState();
        let extraDraft!: ReturnType<typeof store.openNewDraft>;
        act(() => {
            extraDraft = store.openNewDraft('parent-1', { agent: 'claude', title: 'Draft Focus' }, sidePaneId);
        });
        const closeBtn = document.querySelector(`[data-testid="sidechat-tab-close-${extraDraft.id}"]`) as HTMLButtonElement;
        expect(closeBtn).not.toBeNull();
        await act(async () => {
            closeBtn.focus();
            closeBtn.click();
        });
        const survivingTabBtn = document.querySelector('[data-testid="sidechat-tab-sc-session-side-live-1"]') as HTMLButtonElement;
        expect(document.activeElement).toBe(survivingTabBtn);

        // At SPLIT_MAX_LEAVES (6), hovering a multi-tab leaf's tab onto another pane's edge shows 'center' merge preview (V3R1-P2-11)
        act(() => {
            for (let i = 0; i < 4; i += 1) {
                store.splitPaneWithLauncher('parent-1', MAIN_SESSION_PANE_ID, 'horizontal', '打开面板');
            }
            store.openNewDraft('parent-1', { agent: 'claude', title: 'Multi 2' }, sidePaneId);
        });
        const multiDraftId = useSideChatWorkspaceStore.getState().workspaces['parent-1'].tabs.at(-1)!.id;
        const multiDragMeta = mocks.draggableTabs.get(multiDraftId)!;
        act(() => {
            mocks.activeDrag = { type: 'paws-split-tab-drag', ...multiDragMeta };
            for (const l of mocks.dragListeners) l(mocks.activeDrag);
        });
        act(() => {
            mocks.dropZones.get(MAIN_SESSION_PANE_ID)?.onZoneChange?.('bottom');
        });
        expect(document.querySelector(`[data-testid=split-pane-drop-preview-${MAIN_SESSION_PANE_ID}-center]`)).not.toBeNull();
        expect(document.querySelector(`[data-testid=split-pane-drop-preview-${MAIN_SESSION_PANE_ID}-bottom]`)).toBeNull();
    });

    it('keeps ArrowLeft tab switch without stale focus capture revert and shows unavailable state when Files feature is disabled (V3R2-P2-1, V3R2-P2-8)', () => {
        const renderStage = (withFilesRenderer: boolean) => (
            <SideChatSplitStage
                parentRootSessionId="parent-1"
                parentExecutionSessionId="parent-1"
                parentConversationSessionIds={['parent-1']}
                parentSession={mocks.sessions['parent-1']}
                visible
                active
                canShowFilePanel={withFilesRenderer}
                onOpenFiles={vi.fn()}
                onOpenCapabilities={vi.fn()}
                renderEmbeddedSession={(id) => <div data-testid={`live-${id}`}>{id}</div>}
                onTransferAnnotationsToTarget={vi.fn(async () => true)}
                stageWidth={1200}
                stageHeight={800}
                onMainPaneRectChange={vi.fn()}
                renderFilesPane={withFilesRenderer ? (mode) => <div data-testid={`files-pane-${mode}`}>files:{mode}</div> : undefined}
                renderCapabilitiesPane={() => <div data-testid="capabilities-pane">caps</div>}
                onCollapseSplit={vi.fn()}
            />
        );

        act(() => root.render(renderStage(true)));
        const store = useSideChatWorkspaceStore.getState();
        const sidePaneId = (document.querySelector('[data-testid=sidechat-workspace]') as HTMLDivElement).getAttribute('data-split-pane')!;
        let filesTabId = '';
        let capsTabId = '';
        act(() => {
            filesTabId = store.openFilesTab('parent-1', '文件', 'allFiles', sidePaneId);
            capsTabId = store.openCapabilitiesTab('parent-1', '能力中心', sidePaneId);
        });
        expect(document.querySelector('[data-testid=capabilities-pane]')).not.toBeNull();

        // Press ArrowLeft on Capabilities tab -> focuses Files tab AND keeps Files selected (no stale onFocusCapture snap-back!) (V3R2-P2-1)
        const capsBtn = document.querySelector(`[data-testid="sidechat-tab-${capsTabId}"]`) as HTMLButtonElement;
        const filesBtn = document.querySelector(`[data-testid="sidechat-tab-${filesTabId}"]`) as HTMLButtonElement;
        act(() => {
            capsBtn.focus();
            capsBtn.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }));
        });
        expect(document.activeElement).toBe(filesBtn);
        expect(document.querySelector('[data-testid=files-pane-allFiles]')).not.toBeNull();
        expect(document.querySelector('[data-testid=capabilities-pane]')).toBeNull();

        // Disabling file features while Files tab is selected shows explicit unavailable state + close action (V3R2-P2-8)
        act(() => root.render(renderStage(false)));
        expect(document.querySelector('[data-testid=sidechat-files-unavailable]')).not.toBeNull();
        expect(document.querySelector('[data-testid=sidechat-files-unavailable-close]')).not.toBeNull();
    });

    it('collapses narrow pane controls into compact overflow menu and disables explicit split buttons at 6 leaves (V3R3-P2-7, V3R3-P2-8)', () => {
        act(() => root.render(
            <SideChatSplitStage
                parentRootSessionId="parent-1"
                parentExecutionSessionId="parent-1"
                parentConversationSessionIds={['parent-1']}
                parentSession={mocks.sessions['parent-1']}
                visible
                active
                canShowFilePanel
                onOpenFiles={vi.fn()}
                onOpenCapabilities={vi.fn()}
                renderEmbeddedSession={(id) => <div data-testid={`live-${id}`}>{id}</div>}
                onTransferAnnotationsToTarget={vi.fn(async () => true)}
                stageWidth={1000}
                stageHeight={700}
                onMainPaneRectChange={vi.fn()}
                onCollapseSplit={vi.fn()}
            />,
        ));

        const store = useSideChatWorkspaceStore.getState();
        act(() => {
            for (let i = 0; i < 4; i += 1) {
                store.splitPaneWithLauncher('parent-1', MAIN_SESSION_PANE_ID, 'horizontal', '打开面板');
            }
        });

        // With 6 horizontal columns in a 1000px stage (~155px each < 260px), headers switch to compact overflow mode (V3R3-P2-7)
        const mainHeader = document.querySelector(`[data-testid="split-pane-header-${MAIN_SESSION_PANE_ID}"]`) as HTMLDivElement;
        expect(mainHeader.getAttribute('data-compact-header')).toBe('true');
        const moreBtn = document.querySelector(`[data-testid="split-pane-more-${MAIN_SESSION_PANE_ID}"]`) as HTMLButtonElement;
        expect(moreBtn).not.toBeNull();
        // Inline split buttons are hidden until overflow opens so the tab strip never shrinks to zero
        expect(document.querySelector(`[data-testid="split-pane-horizontal-${MAIN_SESSION_PANE_ID}"]`)).toBeNull();

        expect(document.querySelectorAll('[data-split-close-pane]')).toHaveLength(5);
        expect(mainHeader.querySelector('[data-split-close-pane]')).toBeNull();

        // Opening the compact overflow menu renders stage-level menu with split buttons disabled at 6 leaves (V3R3-P2-7, V3R3-P2-8)
        act(() => { moreBtn.click(); });
        const menu = document.querySelector(`[data-testid="split-pane-more-menu-${MAIN_SESSION_PANE_ID}"]`) as HTMLDivElement;
        expect(menu).not.toBeNull();
        const splitHBtn = document.querySelector(`[data-testid="split-pane-horizontal-${MAIN_SESSION_PANE_ID}"]`) as HTMLButtonElement;
        const splitVBtn = document.querySelector(`[data-testid="split-pane-vertical-${MAIN_SESSION_PANE_ID}"]`) as HTMLButtonElement;
        expect(splitHBtn.disabled).toBe(true);
        expect(splitVBtn.disabled).toBe(true);
    });

    it('fuses Main pane header when single-tab, auto-reveals tab strip on merge, promotes blank initial launcher, and dismisses Add popover via Escape/outside click (Scheme A)', async () => {
        const reportedMainRects: MainPaneBodyRect[] = [];
        // Start with a fresh parent that has no live side sessions yet (only blank initial launcher).
        mocks.sessions = {
            'parent-fresh': {
                ...mocks.sessions['parent-1'],
                id: 'parent-fresh',
                metadata: { ...mocks.sessions['parent-1'].metadata!, flavor: 'claude', name: 'Fresh Main' },
            },
        };
        const renderFresh = (visible = true) => (
            <SideChatSplitStage
                parentRootSessionId="parent-fresh"
                parentExecutionSessionId="parent-fresh"
                parentConversationSessionIds={['parent-fresh']}
                parentSession={mocks.sessions['parent-fresh']}
                visible={visible}
                active={visible}
                fuseMainHeader
                canShowFilePanel
                onOpenFiles={vi.fn()}
                onOpenCapabilities={vi.fn()}
                renderEmbeddedSession={(id) => <div data-testid={`live-${id}`}>{id}</div>}
                onTransferAnnotationsToTarget={vi.fn(async () => true)}
                stageWidth={1200}
                stageHeight={800}
                onMainPaneRectChange={rect => reportedMainRects.push(rect)}
                renderFilesPane={(mode) => <div data-testid={`files-pane-${mode}`}>files:{mode}</div>}
                renderCapabilitiesPane={() => <div data-testid="capabilities-pane">caps</div>}
                onCollapseSplit={vi.fn()}
            />
        );

        act(() => root.render(renderFresh(true)));

        // 1. Fresh stage with fuseMainHeader auto-promotes blank launcher straight to a ready-to-type Side Chat draft (1-step UX)
        const wsAfterOpen = useSideChatWorkspaceStore.getState().workspaces['parent-fresh'];
        expect(wsAfterOpen.tabs).toHaveLength(1);
        expect(wsAfterOpen.tabs[0].kind).toBe('sidechat-draft');

        // 2. Single-tab Main pane omits the redundant Orca tab header and occupies the full card height (y=0, height=800, fusedHeader=true)
        expect(document.querySelector(`[data-testid="split-pane-header-${MAIN_SESSION_PANE_ID}"]`)).toBeNull();
        const fusedRect = reportedMainRects.at(-1)!;
        expect(fusedRect.visible).toBe(true);
        expect(fusedRect.fusedHeader).toBe(true);
        expect(fusedRect.y).toBe(0);
        expect(fusedRect.height).toBe(800);
        expect(fusedRect.isCollapseHost).toBe(false);

        // 3. Clicking '+' on the side pane opens the stage-level Add menu; Escape closes it and restores focus to '+'
        const sidePaneId = (document.querySelector('[data-testid=sidechat-workspace]') as HTMLDivElement).getAttribute('data-split-pane')!;
        const sideAddBtn = document.querySelector(`[data-testid="split-pane-add-${sidePaneId}"]`) as HTMLButtonElement;
        act(() => { sideAddBtn.click(); });
        expect(document.querySelector(`[data-testid="split-pane-add-menu-${sidePaneId}"]`)).not.toBeNull();
        act(() => {
            document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        });
        expect(document.querySelector(`[data-testid="split-pane-add-menu-${sidePaneId}"]`)).toBeNull();
        expect(document.activeElement).toBe(sideAddBtn);

        // 4. Merging a side tab into Main pane auto-reveals the Orca tab header (fusedHeader=false, y=48, height=752)
        const draftTabId = wsAfterOpen.tabs[0].id;
        act(() => {
            useSideChatWorkspaceStore.getState().moveTabToPane('parent-fresh', draftTabId, MAIN_SESSION_PANE_ID, 'center');
            useSideChatWorkspaceStore.getState().setPaneActiveTab('parent-fresh', MAIN_SESSION_PANE_ID, MAIN_SESSION_TAB_ID);
        });
        expect(document.querySelector(`[data-testid="split-pane-header-${MAIN_SESSION_PANE_ID}"]`)).not.toBeNull();
        const mergedRect = reportedMainRects.at(-1)!;
        expect(mergedRect.fusedHeader).toBe(false);
        expect(mergedRect.y).toBe(48);
        expect(mergedRect.height).toBe(800 - 48);

        // 5. Moving that tab back out to the LEFT of Main restores fusedHeader=true AND makes Main the top-right collapse host!
        act(() => {
            useSideChatWorkspaceStore.getState().moveTabToPane('parent-fresh', draftTabId, MAIN_SESSION_PANE_ID, 'left');
        });
        expect(document.querySelector(`[data-testid="split-pane-header-${MAIN_SESSION_PANE_ID}"]`)).toBeNull();
        const rightMainRect = reportedMainRects.at(-1)!;
        expect(rightMainRect.fusedHeader).toBe(true);
        expect(rightMainRect.y).toBe(0);
        expect(rightMainRect.height).toBe(800);
        expect(rightMainRect.isCollapseHost).toBe(true);

        // 6. Explicitly closing the last side tab while visible stays on fallback launcher (does not immediately resurrect a draft)
        const closeDraftBtn = document.querySelector(`[data-testid="sidechat-tab-close-${draftTabId}"]`) as HTMLButtonElement;
        await act(async () => { closeDraftBtn.click(); });
        expect(useSideChatWorkspaceStore.getState().workspaces['parent-fresh'].tabs[0].kind).toBe('launcher');

        // 7. Collapsing and reopening promotes that blank launcher to a fresh ready-to-type draft again
        act(() => root.render(renderFresh(false)));
        act(() => root.render(renderFresh(true)));
        expect(useSideChatWorkspaceStore.getState().workspaces['parent-fresh'].tabs[0].kind).toBe('sidechat-draft');
    });

    it('renders delegated-task and native subagent tabs with live status badges inside balanced right-side panes and supports closing', async () => {
        mocks.sessions['parent-substage'] = makeSession('parent-substage');
        act(() => {
            useSideChatWorkspaceStore.getState().tileSubagentsInStage('parent-substage', [
                { kind: 'delegated-task', taskId: 'rev-1', parentSessionId: 'parent-substage', title: 'Steward 复审' },
                { kind: 'subagent', activityId: 'sub-2', parentSessionId: 'parent-substage', title: '代码检索', provider: 'claude' },
            ], { stageWidth: 1600, stageHeight: 900 });
        });

        const renderStage = () => (
            <SideChatSplitStage
                parentRootSessionId="parent-substage"
                parentExecutionSessionId="parent-substage"
                parentConversationSessionIds={['parent-substage']}
                parentSession={mocks.sessions['parent-substage']}
                visible
                active
                fuseMainHeader
                canShowFilePanel
                onOpenFiles={vi.fn()}
                onOpenCapabilities={vi.fn()}
                renderEmbeddedSession={(id) => <div data-testid={`live-${id}`}>{id}</div>}
                onTransferAnnotationsToTarget={vi.fn(async () => true)}
                stageWidth={1600}
                stageHeight={900}
                onMainPaneRectChange={vi.fn()}
                renderDelegatedTaskPane={(tab) => <div data-testid={`delegated-body-${tab.taskId}`}>delegated:{tab.title}</div>}
                renderSubagentPane={(tab) => <div data-testid={`subagent-body-${tab.activityId}`}>subagent:{tab.title}</div>}
                resolveSubagentTabMeta={(tab) => tab.kind === 'delegated-task'
                    ? { title: 'Steward 第 2 轮复审', status: 'running', badge: 'v2/3' }
                    : { title: '代码检索', status: 'completed' }}
                onCollapseSplit={vi.fn()}
            />
        );

        act(() => root.render(renderStage()));

        expect(document.querySelector('[data-testid="delegated-body-rev-1"]')?.textContent).toBe('delegated:Steward 复审');
        expect(document.querySelector('[data-testid="subagent-body-sub-2"]')?.textContent).toBe('subagent:代码检索');
        expect(document.querySelector('[data-testid="sidechat-tab-status-sc-delegated-rev-1"]')?.getAttribute('data-status')).toBe('running');
        expect(document.querySelector('[data-testid="sidechat-tab-badge-sc-delegated-rev-1"]')?.textContent).toBe('v2/3');
        expect(document.querySelector('[data-testid="sidechat-tab-status-sc-subagent-sub-2"]')?.getAttribute('data-status')).toBe('completed');

        // Closing one subagent tab removes it cleanly while keeping the sibling pane visible
        const closeBtn = document.querySelector('[data-testid="sidechat-tab-close-sc-subagent-sub-2"]') as HTMLButtonElement;
        await act(async () => { closeBtn.click(); });
        expect(document.querySelector('[data-testid="subagent-body-sub-2"]')).toBeNull();
        expect(document.querySelector('[data-testid="delegated-body-rev-1"]')).not.toBeNull();
    });

    it('aligns SideChatDraftView composer padding, bottom inset, reading width, and maxInputHeight with SessionView while keeping narrow compact mode', () => {
        mocks.sessions['parent-align'] = makeSession('parent-align');
        act(() => {
            useSideChatWorkspaceStore.getState().openNewDraft('parent-align', { agent: 'codex', title: 'Align Draft' });
        });

        const renderStage = (stageWidth: number, stageHeight: number, composerBottomInset = 0) => (
            <SideChatSplitStage
                parentRootSessionId="parent-align"
                parentExecutionSessionId="parent-align"
                parentConversationSessionIds={['parent-align']}
                parentSession={mocks.sessions['parent-align']}
                visible
                active
                fuseMainHeader
                canShowFilePanel
                composerBottomInset={composerBottomInset}
                onOpenFiles={vi.fn()}
                onOpenCapabilities={vi.fn()}
                renderEmbeddedSession={(id) => <div data-testid={`live-${id}`}>{id}</div>}
                onTransferAnnotationsToTarget={vi.fn(async () => true)}
                stageWidth={stageWidth}
                stageHeight={stageHeight}
                onMainPaneRectChange={vi.fn()}
                onCollapseSplit={vi.fn()}
            />
        );

        // 1. Standard wide/tall desktop split (side pane >= 420 wide and body >= 760 tall)
        act(() => root.render(renderStage(1400, 900, 0)));
        let shell = document.querySelector('[data-testid="sidechat-draft-composer-shell"]') as HTMLDivElement;
        let composer = document.querySelector('[data-testid="composer-input-panel"]') as HTMLDivElement;
        const sideBody = document.querySelector('[data-testid="sidechat-workspace"]') as HTMLDivElement;
        const wideSideWidth = Number.parseFloat(sideBody.style.width);
        expect(wideSideWidth).toBeGreaterThanOrEqual(420);
        expect(shell.style.paddingBottom).toBe('8px');
        expect(composer.getAttribute('data-horizontal-padding')).toBe('12');
        expect(composer.getAttribute('data-compact')).toBe('false');
        expect(composer.getAttribute('data-max-input-height')).toBe('');
        expect(composer.getAttribute('data-max-context-height')).toBe('');
        expect(composer.getAttribute('data-reading-width')).toBe(String(wideSideWidth));

        // 2. Narrow side pane (< 420 wide) preserves compact=true and forwards safe-area bottom inset
        act(() => root.render(renderStage(800, 900, 12)));
        shell = document.querySelector('[data-testid="sidechat-draft-composer-shell"]') as HTMLDivElement;
        composer = document.querySelector('[data-testid="composer-input-panel"]') as HTMLDivElement;
        const narrowSideWidth = Number.parseFloat((document.querySelector('[data-testid="sidechat-workspace"]') as HTMLDivElement).style.width);
        expect(narrowSideWidth).toBeLessThan(420);
        expect(shell.style.paddingBottom).toBe('20px');
        expect(composer.getAttribute('data-horizontal-padding')).toBe('12');
        expect(composer.getAttribute('data-compact')).toBe('true');
        expect(composer.getAttribute('data-reading-width')).toBe(String(narrowSideWidth));

        // 3. Short split pane (< 760 body height) applies the exact SessionView short-pane height formula
        act(() => root.render(renderStage(1400, 448, 0)));
        composer = document.querySelector('[data-testid="composer-input-panel"]') as HTMLDivElement;
        // bodyHeight = 448 - 48 (PANE_HEADER_HEIGHT) = 400 -> floor(400 * 0.28) = 112, floor(400 * 0.18) = 72
        expect(composer.getAttribute('data-compact')).toBe('false');
        expect(composer.getAttribute('data-max-input-height')).toBe('112');
        expect(composer.getAttribute('data-max-context-height')).toBe('72');
    });
});
