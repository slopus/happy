// @vitest-environment jsdom
import * as React from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Session } from '@/sync/storageTypes';
import { listLeaves, MAIN_SESSION_PANE_ID, MAIN_SESSION_TAB_ID, SPLIT_DEFAULT_GAP, SPLIT_STRIP_MAX_LEAVES } from './splitPaneTree';
import type { SplitTabDragPayload } from './splitTabDrag';

const mocks = vi.hoisted(() => ({
    accountKey: 'acct-strip-test',
    sessions: {} as Record<string, Session>,
    activeDrag: null as SplitTabDragPayload | null,
    dragListeners: new Set<(payload: SplitTabDragPayload | null) => void>(),
    dropZones: new Map<string, { onZoneChange?: (z: any) => void; onDropTab: (p: SplitTabDragPayload, z: any) => void }>(),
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
    accountStorageId: () => 'strip-test-storage',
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
    const MessageComposer = ReactModule.forwardRef((props: any, _ref: any) => (
        <div data-testid="composer-input-panel">{props.contextContent}</div>
    ));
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
vi.mock('@/sync/sessionChain', () => ({
    createConversationSessionResolver: (sessions: Record<string, Session>) => ({
        resolveActive: (id: string) => (sessions[id] ? id : null),
        resolveRoot: (id: string) => id,
        getChain: (id: string) => (sessions[id] ? [id] : null),
    }),
    resolveConversationSessionId: (sessions: Record<string, Session>, id: string) => (sessions[id] ? id : null),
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
vi.mock('@/components/annotations/annotationTransferTracker', () => ({
    clearTransferredForTarget: vi.fn(),
    rebindTransferredTarget: vi.fn(),
    removeTransferredAnnotation: vi.fn(),
}));
vi.mock('./sideChatDraftPersistence', async () => {
    const shared = await import('./sideChatDraftPersistence.shared');
    return {
        ...shared,
        loadPersistedSideChatDrafts: () => [],
        savePersistedSideChatDrafts: vi.fn(),
        flushPersistedSideChatDrafts: vi.fn(async () => {}),
        loadPersistedSideChatLayout: () => null,
        savePersistedSideChatLayout: vi.fn(),
        getSideChatFirstTurnReceipt: () => null,
        hasSideChatFirstTurnReceipt: () => false,
        recordSideChatFirstTurnReceipt: vi.fn(async () => {}),
        retireSideChatFirstTurnReceipt: vi.fn(async () => {}),
    };
});
vi.mock('./bringBackRuntime', () => ({ bringBackDraftStore: { add: vi.fn() } }));
vi.mock('./splitTabDrag', () => ({
    getActiveSplitTabDrag: () => mocks.activeDrag,
    subscribeSplitTabDragActive: (listener: (payload: SplitTabDragPayload | null) => void) => {
        mocks.dragListeners.add(listener);
        return () => { mocks.dragListeners.delete(listener); };
    },
    registerDraggableSplitTab: () => () => {},
    registerSplitPaneDropZone: (_el: HTMLElement | null, args: any) => {
        mocks.dropZones.set(args.paneId, { onZoneChange: args.onZoneChange, onDropTab: args.onDropTab });
        return () => { mocks.dropZones.delete(args.paneId); };
    },
}));

import { SideChatSplitStage } from './SideChatWorkspace.web';
import {
    getSplitStripPreferences,
    getStripPaneWidths,
    resetSplitStripPreferencesForTest,
    resetStripPaneWidthsForTest,
    setSplitStripPreferences,
} from './splitStripLayout.web';
import { useSideChatWorkspaceStore } from './useSideChatWorkspaceStore';
import type { MainPaneBodyRect } from './SideChatWorkspace';
import { annotationDraftStore } from '@/components/annotations/annotationRuntime';
import { updateDictatingSplitTab } from '@/voice/dictatingSplitTabRegistry';

function flushAnimationFrames(count = 2): Promise<void> {
    return new Promise((resolve) => {
        let remaining = count;
        const step = () => {
            remaining -= 1;
            if (remaining <= 0) resolve();
            else requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
    });
}

function makeSession(
    id: string,
    parentSessionId?: string,
    options?: { thinking?: boolean; permissionPending?: boolean; title?: string },
): Session {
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
            summary: { text: options?.title ?? (parentSessionId ? `Side ${id}` : 'Main Chat'), updatedAt: 1000 },
            ...(parentSessionId ? { sideChat: { version: 1 as const, parentSessionId } } : {}),
        },
        metadataVersion: 1,
        agentState: options?.permissionPending
            ? { requests: { 'req-1': { tool: 'Bash', arguments: {}, createdAt: 1000 } } }
            : null,
        agentStateVersion: 1,
        thinking: Boolean(options?.thinking),
        thinkingAt: options?.thinking ? 1000 : 0,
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
    resetSplitStripPreferencesForTest();
    resetStripPaneWidthsForTest();
    useSideChatWorkspaceStore.getState().resetForTest();
    mocks.sessions = {
        'parent-1': makeSession('parent-1', undefined, { thinking: true, title: '主会话' }),
        'side-live-1': makeSession('side-live-1', 'parent-1', { title: '侧会话 1' }),
    };
    mocks.activeDrag = null;
    mocks.dragListeners.clear();
    mocks.dropZones.clear();
});

afterEach(() => {
    act(() => root.unmount());
    mount.remove();
});

describe('SideChatSplitStage horizontal scrollable strip mode', () => {
    it('renders horizontal strip by default, supports >6 columns, widens a column, reorders columns, and switches strip <-> grid without unmounting live sessions', () => {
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
        const scrollOffsets: number[] = [];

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
                renderEmbeddedSession={id => <ProbeSession id={id} />}
                onTransferAnnotationsToTarget={vi.fn(async () => true)}
                stageWidth={1520}
                stageHeight={900}
                onMainPaneRectChange={rect => reportedMainRects.push(rect)}
                onMainPaneScrollOffsetChange={offset => scrollOffsets.push(offset)}
                onCollapseSplit={vi.fn()}
            />,
        ));

        // 1. Strip mode active by default with minimap bar and scroll host
        const stage = document.querySelector('[data-testid=sidechat-split-stage]') as HTMLDivElement;
        expect(stage.getAttribute('data-split-layout-mode')).toBe('strip');
        expect(document.querySelector('[data-testid=split-strip-bar]')).not.toBeNull();
        expect(document.querySelector('[data-testid=sidechat-stage-scroll-host]')).not.toBeNull();
        expect(mountCount).toBe(1);
        expect(unmountCount).toBe(0);

        // 2. Append columns past classic SPLIT_MAX_LEAVES (6) up to 8 total panes!
        for (let i = 0; i < 6; i += 1) {
            const addBtn = document.querySelector('[data-testid=split-strip-add-column]') as HTMLButtonElement;
            expect(addBtn.disabled).toBe(false);
            act(() => { addBtn.click(); });
        }
        const wsAfterAdd = useSideChatWorkspaceStore.getState().workspaces['parent-1'];
        const leavesAfterAdd = listLeaves(wsAfterAdd.layout);
        expect(leavesAfterAdd).toHaveLength(8);
        expect(leavesAfterAdd.length).toBeLessThan(SPLIT_STRIP_MAX_LEAVES);

        // Every column locks cleanly at default uniform width 420px rather than squishing!
        const firstSidePaneId = leavesAfterAdd.find(l => l.id !== MAIN_SESSION_PANE_ID)!.id;
        const firstSideChrome = document.querySelector(`[data-testid="split-pane-chrome-${firstSidePaneId}"]`) as HTMLDivElement;
        expect(firstSideChrome.style.width).toBe('420px');

        // 3. Temporarily widen a column to 720px and restore cleanly
        const widenBtn = document.querySelector(`[data-testid="split-pane-widen-${firstSidePaneId}"]`) as HTMLButtonElement;
        act(() => { widenBtn.click(); });
        expect((document.querySelector(`[data-testid="split-pane-chrome-${firstSidePaneId}"]`) as HTMLDivElement).style.width).toBe('720px');
        act(() => { widenBtn.click(); });
        expect((document.querySelector(`[data-testid="split-pane-chrome-${firstSidePaneId}"]`) as HTMLDivElement).style.width).toBe('420px');

        // 4. Reorder column right without unmounting live session
        const sideOrderBefore = listLeaves(useSideChatWorkspaceStore.getState().workspaces['parent-1'].layout)
            .filter(l => !l.tabIds.includes(MAIN_SESSION_TAB_ID))
            .map(l => l.id);
        const moveRightBtn = document.querySelector(`[data-testid="split-pane-move-right-${sideOrderBefore[0]}"]`) as HTMLButtonElement;
        act(() => { moveRightBtn.click(); });
        const sideOrderAfter = listLeaves(useSideChatWorkspaceStore.getState().workspaces['parent-1'].layout)
            .filter(l => !l.tabIds.includes(MAIN_SESSION_TAB_ID))
            .map(l => l.id);
        expect(sideOrderAfter[1]).toBe(sideOrderBefore[0]);
        expect(unmountCount).toBe(0);

        // 5. Open settings popover, adjust preset width, switch strip -> grid -> strip with ZERO unmounts!
        const settingsTrigger = document.querySelector('[data-testid=split-strip-settings-trigger]') as HTMLButtonElement;
        act(() => { settingsTrigger.click(); });
        expect(document.querySelector('[data-testid=split-strip-settings-popover]')).not.toBeNull();

        act(() => { (document.querySelector('[data-testid=split-strip-width-preset-660]') as HTMLButtonElement).click(); });
        expect((document.querySelector(`[data-testid="split-pane-chrome-${firstSidePaneId}"]`) as HTMLDivElement).style.width).toBe('660px');

        act(() => { (document.querySelector('[data-testid=split-strip-mode-grid]') as HTMLButtonElement).click(); });
        expect(stage.getAttribute('data-split-layout-mode')).toBe('grid');
        expect(document.querySelector('[data-testid=split-strip-bar]')).toBeNull();
        expect(mountCount).toBe(1);
        expect(unmountCount).toBe(0);

        // Switch right back from grid -> strip without unmounting!
        const switchBackBtn = document.querySelector('[data-testid=split-grid-switch-to-strip]')
            ?? (() => {
                const moreBtns = Array.from(document.querySelectorAll('[data-testid^="split-pane-more-"]')) as HTMLButtonElement[];
                act(() => { moreBtns[0]?.click(); });
                return document.querySelector('[data-testid=split-grid-switch-to-strip]');
            })();
        expect(switchBackBtn).not.toBeNull();
        act(() => { (switchBackBtn as HTMLButtonElement).click(); });
        expect(stage.getAttribute('data-split-layout-mode')).toBe('strip');
        expect(mountCount).toBe(1);
        expect(unmountCount).toBe(0);

        // 6. Unpin Main and verify scroll offset syncs imperatively to SessionView
        act(() => { (document.querySelector('[data-testid=split-strip-pin-main]') as HTMLButtonElement).click(); });
        const scroller = document.querySelector('[data-testid=sidechat-stage-scroll-host]') as HTMLDivElement;
        scroller.scrollLeft = 480;
        act(() => { scroller.dispatchEvent(new Event('scroll')); });
        expect(scrollOffsets.at(-1)).toBe(480);
    });

    it('surfaces off-screen permission-required columns in the minimap bar and jumps to them on click', async () => {
        mocks.sessions['side-attn'] = makeSession('side-attn', 'parent-1', {
            permissionPending: true,
            title: '等待确认的远端任务',
        });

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
                renderEmbeddedSession={id => <div>{id}</div>}
                onTransferAnnotationsToTarget={vi.fn(async () => true)}
                stageWidth={1280}
                stageHeight={860}
                onMainPaneRectChange={vi.fn()}
                onCollapseSplit={vi.fn()}
            />,
        ));

        // Open 3 extra draft columns and move the permission-required live session to the far-right column
        for (let i = 0; i < 3; i += 1) {
            act(() => { (document.querySelector('[data-testid=split-strip-add-column]') as HTMLButtonElement).click(); });
        }
        const leaves = listLeaves(useSideChatWorkspaceStore.getState().workspaces['parent-1'].layout);
        const lastPaneId = leaves[leaves.length - 1].id;
        act(() => {
            useSideChatWorkspaceStore.getState().moveTabToPane('parent-1', 'sc-session-side-attn', lastPaneId, 'center');
        });

        // Reset scroll to left so the rightmost permission-required column sits off-screen right
        const scroller = document.querySelector('[data-testid=sidechat-stage-scroll-host]') as HTMLDivElement;
        scroller.scrollLeft = 0;
        act(() => { scroller.dispatchEvent(new Event('scroll')); });
        await act(async () => { await flushAnimationFrames(); });

        const pill = document.querySelector(`[data-testid="split-strip-pill-${lastPaneId}"]`) as HTMLButtonElement;
        expect(pill).not.toBeNull();
        expect(pill.getAttribute('data-status')).toBe('attention');

        // Off-screen right attention alert chip renders inside the minimap bar and focuses the column on click
        const rightAlert = document.querySelector('[data-testid=split-strip-alert-right]') as HTMLButtonElement;
        expect(rightAlert).not.toBeNull();
        expect(rightAlert.textContent).toContain('待确认');
        act(() => { rightAlert.click(); });
        expect(useSideChatWorkspaceStore.getState().workspaces['parent-1'].focusedPaneId).toBe(lastPaneId);

        // Test keyboard Alt+1 focus Main (including macOS event.code Digit1)
        act(() => {
            window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Digit1', key: '¡', altKey: true, bubbles: true }));
        });
        expect(useSideChatWorkspaceStore.getState().workspaces['parent-1'].focusedPaneId).toBe(MAIN_SESSION_PANE_ID);

        // Escape closes settings popover and restores focus to trigger
        const trigger = document.querySelector('[data-testid=split-strip-settings-trigger]') as HTMLButtonElement;
        act(() => { trigger.click(); });
        expect(document.querySelector('[data-testid=split-strip-settings-popover]')).not.toBeNull();
        act(() => {
            document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        });
        expect(document.querySelector('[data-testid=split-strip-settings-popover]')).toBeNull();
        expect(document.activeElement).toBe(trigger);
    });

    it('keeps multi-tab Main chrome clickable in strip mode, preserves unpinned Main header stacking, and guards Alt shortcuts in inputs and modals', () => {
        const onCollapseSplit = vi.fn();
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
                renderEmbeddedSession={id => <div>{id}</div>}
                onTransferAnnotationsToTarget={vi.fn(async () => true)}
                stageWidth={1520}
                stageHeight={900}
                onMainPaneRectChange={vi.fn()}
                onCollapseSplit={onCollapseSplit}
            />,
        ));

        // Strip bar always exposes an accessible collapse-split button
        const stripCollapse = document.querySelector('[data-testid=split-strip-collapse-split]') as HTMLButtonElement;
        expect(stripCollapse).not.toBeNull();
        act(() => { stripCollapse.click(); });
        expect(onCollapseSplit).toHaveBeenCalledTimes(1);

        // Unpin Main at scrollLeft=0 must NOT teleport Main off-screen
        const scrollerBeforeUnpin = document.querySelector('[data-testid=sidechat-stage-scroll-host]') as HTMLDivElement;
        expect(scrollerBeforeUnpin.scrollLeft).toBe(0);
        act(() => { (document.querySelector('[data-testid=split-strip-pin-main]') as HTMLButtonElement).click(); });
        const scrollHost = document.querySelector('[data-testid=sidechat-stage-scroll-host]') as HTMLDivElement;
        expect(scrollHost.scrollLeft).toBe(0);
        const mainHeaderBeforeSwitch = document.querySelector(`[data-testid="split-pane-chrome-${MAIN_SESSION_PANE_ID}"]`) as HTMLDivElement;
        expect(mainHeaderBeforeSwitch).not.toBeNull();
        expect(scrollHost.contains(mainHeaderBeforeSwitch)).toBe(false);
        expect(Boolean(scrollHost.compareDocumentPosition(mainHeaderBeforeSwitch) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);

        // Re-pin Main at scrollLeft=0, then open a secondary tab inside Main pane ->
        // auto-unpinning must keep scrollLeft=0 so Main pane stays right in view and its chrome renders inside scroll host.
        act(() => { (document.querySelector('[data-testid=split-strip-pin-main]') as HTMLButtonElement).click(); });
        expect(scrollHost.scrollLeft).toBe(0);
        act(() => {
            useSideChatWorkspaceStore.getState().openNewDraft(
                'parent-1',
                { agent: 'claude', title: '主列新对话' },
                MAIN_SESSION_PANE_ID,
            );
        });
        expect(scrollHost.scrollLeft).toBe(0);
        const mainChrome = document.querySelector(`[data-testid="split-pane-chrome-${MAIN_SESSION_PANE_ID}"]`) as HTMLDivElement;
        expect(scrollHost.contains(mainChrome)).toBe(true);

        // Clicking the Main tab button inside Main chrome switches back to MAIN_SESSION_TAB_ID
        const mainTabBtn = document.querySelector(`[data-split-tab-pill="${MAIN_SESSION_TAB_ID}"] button`) as HTMLButtonElement
            ?? document.querySelector(`[data-split-tab-pill="${MAIN_SESSION_TAB_ID}"]`) as HTMLElement;
        expect(mainTabBtn).not.toBeNull();
        act(() => { mainTabBtn.click(); });
        const wsAfterSwitch = useSideChatWorkspaceStore.getState().workspaces['parent-1'];
        expect(listLeaves(wsAfterSwitch.layout).find(l => l.id === MAIN_SESSION_PANE_ID)?.activeTabId).toBe(MAIN_SESSION_TAB_ID);

        // Editable input guard: macOS Option+Arrow / Option+P / Option+N inside <textarea> must NOT be hijacked
        const textarea = document.createElement('textarea');
        document.body.append(textarea);
        textarea.focus();
        const pinBefore = getSplitStripPreferences().pinMain;
        const leafCountBefore = listLeaves(useSideChatWorkspaceStore.getState().workspaces['parent-1'].layout).length;
        const focusedBefore = useSideChatWorkspaceStore.getState().workspaces['parent-1'].focusedPaneId;
        act(() => {
            textarea.dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowRight', key: 'ArrowRight', altKey: true, bubbles: true }));
            textarea.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyP', key: 'π', altKey: true, bubbles: true }));
            textarea.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyN', key: '˜', altKey: true, bubbles: true }));
        });
        expect(getSplitStripPreferences().pinMain).toBe(pinBefore);
        expect(listLeaves(useSideChatWorkspaceStore.getState().workspaces['parent-1'].layout).length).toBe(leafCountBefore);
        expect(useSideChatWorkspaceStore.getState().workspaces['parent-1'].focusedPaneId).toBe(focusedBefore);
        textarea.remove();

        // Modal dialog guard: Alt+P is ignored while an aria-modal dialog is open
        const modal = document.createElement('div');
        modal.setAttribute('role', 'dialog');
        modal.setAttribute('aria-modal', 'true');
        document.body.append(modal);
        act(() => {
            window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyP', key: 'π', altKey: true, bubbles: true }));
        });
        expect(getSplitStripPreferences().pinMain).toBe(pinBefore);
        modal.remove();

        // Outside editable inputs and modals, macOS Option+P (code=KeyP, key=π) toggles pinMain
        act(() => {
            window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyP', key: 'π', altKey: true, bubbles: true }));
        });
        expect(getSplitStripPreferences().pinMain).toBe(!pinBefore);
    });

    it('preserves scroll across maximize/restore, shifts scroll smoothly across pinMain toggle, dismisses popovers on scroll, and retains Grid->Strip escape when fuseMainHeader hides Main chrome', async () => {
        act(() => root.render(
            <SideChatSplitStage
                parentRootSessionId="parent-1"
                parentExecutionSessionId="parent-1"
                parentConversationSessionIds={['parent-1']}
                parentSession={mocks.sessions['parent-1']}
                active
                fuseMainHeader
                canShowFilePanel
                onOpenFiles={vi.fn()}
                onOpenCapabilities={vi.fn()}
                renderEmbeddedSession={id => <div>{id}</div>}
                onTransferAnnotationsToTarget={vi.fn(async () => true)}
                stageWidth={1280}
                stageHeight={860}
                onMainPaneRectChange={vi.fn()}
                onCollapseSplit={vi.fn()}
            />,
        ));

        for (let i = 0; i < 4; i += 1) {
            act(() => { (document.querySelector('[data-testid=split-strip-add-column]') as HTMLButtonElement).click(); });
        }
        const leaves = listLeaves(useSideChatWorkspaceStore.getState().workspaces['parent-1'].layout);
        const sidePaneId = leaves.find(l => l.id !== MAIN_SESSION_PANE_ID)!.id;

        // Open pane '+' popover and confirm horizontal scroll dismisses it
        const addTabTrigger = document.querySelector(`[data-testid="split-pane-add-${sidePaneId}"]`) as HTMLButtonElement;
        act(() => { addTabTrigger.click(); });
        expect(document.querySelector(`[data-testid="split-pane-add-menu-${sidePaneId}"]`)).not.toBeNull();

        const scroller = document.querySelector('[data-testid=sidechat-stage-scroll-host]') as HTMLDivElement;
        scroller.scrollLeft = 428;
        act(() => { scroller.dispatchEvent(new Event('scroll')); });
        await act(async () => { await flushAnimationFrames(); });
        expect(document.querySelector(`[data-testid="split-pane-add-menu-${sidePaneId}"]`)).toBeNull();

        // Scroll slightly within the same visibility window (no React visibility change) and reopen '+' popover:
        // its screen left must align to live scroller.scrollLeft rather than stale visibility-throttled state!
        const secondSidePaneId = leaves.filter(l => l.id !== MAIN_SESSION_PANE_ID)[1]!.id;
        scroller.scrollLeft = 480;
        act(() => { scroller.dispatchEvent(new Event('scroll')); });
        await act(async () => { await flushAnimationFrames(); });
        act(() => { (document.querySelector(`[data-testid="split-pane-add-${secondSidePaneId}"]`) as HTMLButtonElement).click(); });
        const addMenuAfterScroll = document.querySelector(`[data-testid="split-pane-add-menu-${secondSidePaneId}"]`) as HTMLDivElement;
        expect(addMenuAfterScroll).not.toBeNull();
        // secondSidePaneId sits at sideScrollLeft (430) + scrollX (430) - liveScrollLeft (480) = 380,
        // right edge = 800, add-menu width = 184 with 8px right inset -> 800 - 184 - 8 = 608px (NOT stale 660px).
        const expectedPopoverLeft = (420 + SPLIT_DEFAULT_GAP) + (420 + SPLIT_DEFAULT_GAP) - 480 + 420 - 184 - 8;
        expect(addMenuAfterScroll.style.left).toBe(`${expectedPopoverLeft}px`);
        // Restore scrollLeft to 428 (also dismisses popover)
        scroller.scrollLeft = 428;
        act(() => { scroller.dispatchEvent(new Event('scroll')); });
        await act(async () => { await flushAnimationFrames(); });

        // Toggling pinMain off/on keeps side columns stationary at the EXACT same scrollLeft,
        // sets overflow-anchor: none, and suspends scroll-snap-type across the transition frames
        // so Chromium CSS Scroll Snap Level 1 cannot re-snap onto shifted columns.
        expect(scroller.style.overflowAnchor).toBe('none');
        act(() => { (document.querySelector('[data-testid=split-strip-pin-main]') as HTMLButtonElement).click(); });
        expect(scroller.style.scrollSnapType).toBe('none');
        expect(scroller.scrollLeft).toBe(428);
        await act(async () => { await flushAnimationFrames(3); });
        expect(scroller.scrollLeft).toBe(428);
        expect(scroller.style.scrollSnapType).toBe('x proximity');

        act(() => { (document.querySelector('[data-testid=split-strip-pin-main]') as HTMLButtonElement).click(); });
        expect(scroller.style.scrollSnapType).toBe('none');
        await act(async () => { await flushAnimationFrames(3); });
        expect(scroller.scrollLeft).toBe(428);
        expect(scroller.style.scrollSnapType).toBe('x proximity');

        // Maximize -> Restore preserves scrollLeft without resetting back to pane #2
        const maxBtn = document.querySelector(`[data-testid="split-pane-maximize-${sidePaneId}"]`) as HTMLButtonElement;
        act(() => { maxBtn.click(); });
        expect(useSideChatWorkspaceStore.getState().workspaces['parent-1'].maximizedPaneId).toBe(sidePaneId);
        const restoreBtn = document.querySelector(`[data-testid="split-pane-maximize-${sidePaneId}"]`) as HTMLButtonElement;
        act(() => { restoreBtn.click(); });
        expect(useSideChatWorkspaceStore.getState().workspaces['parent-1'].maximizedPaneId).toBeNull();
        expect(scroller.scrollLeft).toBe(428);

        // Reorder Main to rightmost leaf, switch to Grid with fuseMainHeader=true -> Grid->Strip button MUST still render on a non-fused pane
        act(() => {
            for (let i = 0; i < leaves.length - 1; i += 1) {
                useSideChatWorkspaceStore.getState().reorderSidePane('parent-1', MAIN_SESSION_PANE_ID, 1);
            }
            setSplitStripPreferences({ mode: 'grid' });
        });
        const stage = document.querySelector('[data-testid=sidechat-split-stage]') as HTMLDivElement;
        expect(stage.getAttribute('data-split-layout-mode')).toBe('grid');
        const escapeBtn = document.querySelector('[data-testid=split-grid-switch-to-strip]')
            ?? (() => {
                const moreBtns = Array.from(document.querySelectorAll('[data-testid^="split-pane-more-"]')) as HTMLButtonElement[];
                for (const btn of moreBtns) {
                    act(() => { btn.click(); });
                    const found = document.querySelector('[data-testid=split-grid-switch-to-strip]');
                    if (found) return found;
                }
                return null;
            })();
        expect(escapeBtn).not.toBeNull();
        act(() => { (escapeBtn as HTMLButtonElement).click(); });
        expect(stage.getAttribute('data-split-layout-mode')).toBe('strip');
    });

    it('supports manual drag/keyboard per-column width resizing on Main and side panes and double-click reset', () => {
        setSplitStripPreferences({ columnWidth: 660, pinMain: true, sizing: 'adaptive' });
        const reportedMainRects: MainPaneBodyRect[] = [];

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
                renderEmbeddedSession={id => <div>{id}</div>}
                onTransferAnnotationsToTarget={vi.fn(async () => true)}
                stageWidth={1800}
                stageHeight={900}
                onMainPaneRectChange={rect => reportedMainRects.push(rect)}
                onCollapseSplit={vi.fn()}
            />,
        ));

        // Open a 3rd column so 3 columns at 660px overflow on an 1800px stage.
        act(() => { (document.querySelector('[data-testid=split-strip-add-column]') as HTMLButtonElement).click(); });
        const leaves = listLeaves(useSideChatWorkspaceStore.getState().workspaces['parent-1'].layout);
        expect(leaves).toHaveLength(3);
        const firstSideId = leaves.find(l => l.id !== MAIN_SESSION_PANE_ID)!.id;

        expect(reportedMainRects.at(-1)?.width).toBe(660);
        expect((document.querySelector(`[data-testid="split-pane-chrome-${firstSideId}"]`) as HTMLDivElement).style.width).toBe('660px');

        // Drag Main column's right edge by +160px -> Main becomes 820px while side columns stay 660px.
        const mainHandle = document.querySelector(`[data-testid="strip-column-resize-${MAIN_SESSION_PANE_ID}"]`) as HTMLDivElement;
        expect(mainHandle).not.toBeNull();
        act(() => {
            mainHandle.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 660, button: 0 }));
            window.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: 820 }));
            window.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, clientX: 820 }));
        });
        expect(reportedMainRects.at(-1)?.width).toBe(820);
        expect((document.querySelector(`[data-testid="split-pane-chrome-${firstSideId}"]`) as HTMLDivElement).style.width).toBe('660px');
        expect(getStripPaneWidths('parent-1')[MAIN_SESSION_PANE_ID]).toBe(820);

        // Keyboard resize on side column (+20px -> 680px), Alt+ArrowRight must NOT swallow strip navigation,
        // and double-click Main handle resets Main back to 660px.
        const sideHandle = document.querySelector(`[data-testid="strip-column-resize-${firstSideId}"]`) as HTMLDivElement;
        expect(sideHandle).not.toBeNull();
        act(() => {
            sideHandle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
        });
        expect((document.querySelector(`[data-testid="split-pane-chrome-${firstSideId}"]`) as HTMLDivElement).style.width).toBe('680px');
        act(() => {
            sideHandle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', code: 'ArrowRight', altKey: true, bubbles: true }));
        });
        expect((document.querySelector(`[data-testid="split-pane-chrome-${firstSideId}"]`) as HTMLDivElement).style.width).toBe('680px');

        // Switching parentRootSessionId must synchronously stop applying parent-1's 820px Main override on Render 1.
        mocks.sessions['parent-2'] = makeSession('parent-2', undefined, { title: '主会话 2' });
        mocks.sessions['side-live-2'] = makeSession('side-live-2', 'parent-2', { title: '侧会话 2' });
        const reportedParent2Rects: MainPaneBodyRect[] = [];
        act(() => root.render(
            <SideChatSplitStage
                parentRootSessionId="parent-2"
                parentExecutionSessionId="parent-2"
                parentConversationSessionIds={['parent-2']}
                parentSession={mocks.sessions['parent-2']}
                active
                canShowFilePanel
                onOpenFiles={vi.fn()}
                onOpenCapabilities={vi.fn()}
                renderEmbeddedSession={id => <div>{id}</div>}
                onTransferAnnotationsToTarget={vi.fn(async () => true)}
                stageWidth={1800}
                stageHeight={900}
                onMainPaneRectChange={rect => reportedParent2Rects.push(rect)}
                onCollapseSplit={vi.fn()}
            />,
        ));
        expect(reportedParent2Rects.every(rect => rect.width !== 820)).toBe(true);

        // Switch back to parent-1 -> saved 820px Main width restores and double-click resets back to 660px.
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
                renderEmbeddedSession={id => <div>{id}</div>}
                onTransferAnnotationsToTarget={vi.fn(async () => true)}
                stageWidth={1800}
                stageHeight={900}
                onMainPaneRectChange={rect => reportedMainRects.push(rect)}
                onCollapseSplit={vi.fn()}
            />,
        ));
        expect(reportedMainRects.at(-1)?.width).toBe(820);
        const restoredMainHandle = document.querySelector(`[data-testid="strip-column-resize-${MAIN_SESSION_PANE_ID}"]`) as HTMLDivElement;
        act(() => {
            restoredMainHandle.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
        });
        expect(reportedMainRects.at(-1)?.width).toBe(660);
        expect(getStripPaneWidths('parent-1')[MAIN_SESSION_PANE_ID]).toBeUndefined();
    });

    it('drops untouched empty side-chat drafts when closing added columns while keeping drafts with text or annotations', () => {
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
                renderEmbeddedSession={id => <div>{id}</div>}
                onTransferAnnotationsToTarget={vi.fn(async () => true)}
                stageWidth={1600}
                stageHeight={900}
                onMainPaneRectChange={vi.fn()}
                onCollapseSplit={vi.fn()}
            />,
        ));

        // Add 4 blank columns via "+ 新开列" (total 6 panes: Main + #2 live + #3..#6 empty drafts)
        for (let i = 0; i < 4; i += 1) {
            act(() => { (document.querySelector('[data-testid=split-strip-add-column]') as HTMLButtonElement).click(); });
        }
        const addedPanes = listLeaves(useSideChatWorkspaceStore.getState().workspaces['parent-1'].layout)
            .filter(l => !l.tabIds.includes(MAIN_SESSION_TAB_ID) && !l.tabIds.includes('sc-session-side-live-1'));
        expect(addedPanes).toHaveLength(4);

        // Give one added column unsent text, one a dragged annotation, and one active voice dictation; leave the 4th blank.
        const wsBefore = useSideChatWorkspaceStore.getState().workspaces['parent-1'];
        const typedDraftTab = wsBefore.tabs.find(t => t.id === addedPanes[1].tabIds[0] && t.kind === 'sidechat-draft')!;
        const annotatedDraftTab = wsBefore.tabs.find(t => t.id === addedPanes[2].tabIds[0] && t.kind === 'sidechat-draft')!;
        const dictatingDraftTab = wsBefore.tabs.find(t => t.id === addedPanes[3].tabIds[0] && t.kind === 'sidechat-draft')!;
        expect(typedDraftTab.kind).toBe('sidechat-draft');
        expect(annotatedDraftTab.kind).toBe('sidechat-draft');
        expect(dictatingDraftTab.kind).toBe('sidechat-draft');
        act(() => {
            useSideChatWorkspaceStore.getState().updateDraft('parent-1', typedDraftTab.id, { draftText: 'keep this note' });
            if (annotatedDraftTab.kind === 'sidechat-draft') {
                annotationDraftStore.add(
                    annotatedDraftTab.draftKey,
                    { messageId: 'm-1', quote: 'quote', anchorText: 'quote', start: 0, end: 5 },
                    'comment',
                );
            }
            updateDictatingSplitTab('parent-1', dictatingDraftTab.id, 1);
        });

        try {
            // Close all 4 added panes via their pane close 'X' buttons.
            for (const pane of [...addedPanes].reverse()) {
                const closeBtn = document.querySelector<HTMLButtonElement>(`[data-split-close-pane="${pane.id}"]`)!;
                expect(closeBtn).not.toBeNull();
                act(() => { closeBtn.click(); });
            }

            const wsAfter = useSideChatWorkspaceStore.getState().workspaces['parent-1'];
            expect(listLeaves(wsAfter.layout)).toHaveLength(2);
            // Live session + typed + annotated + active-dictating drafts survive; the untouched blank draft is gone!
            expect(wsAfter.tabs.map(t => t.id).sort()).toEqual(
                ['sc-session-side-live-1', typedDraftTab.id, annotatedDraftTab.id, dictatingDraftTab.id].sort(),
            );
        } finally {
            updateDictatingSplitTab('parent-1', dictatingDraftTab.id, -1);
        }
    });
});
