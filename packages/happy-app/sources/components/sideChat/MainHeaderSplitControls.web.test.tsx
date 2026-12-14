/**
 * @vitest-environment jsdom
 */
import * as React from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MAIN_SESSION_PANE_ID, MAIN_SESSION_TAB_ID } from './splitPaneTree';

const mocks = vi.hoisted(() => ({
    registeredDrag: null as Record<string, unknown> | null,
    cleanupDrag: vi.fn(),
}));

vi.mock('react-native-unistyles', () => ({
    useUnistyles: () => ({
        theme: {
            dark: true,
            colors: {
                surface: '#1b1d24',
                surfaceHigh: '#242731',
                surfacePressed: '#2e3240',
                surfaceSelected: '#353a4a',
                divider: '#404556',
                text: '#f5f6fa',
                textSecondary: '#9ca3b5',
                accent: '#6fa8dc',
                header: { tint: '#f5f6fa' },
                shadow: { color: 'rgba(0,0,0,0.4)', opacity: 0.4 },
            },
        },
    }),
}));

vi.mock('@/text', () => ({
    t: (key: string) => key,
}));

vi.mock('./splitTabDrag', () => ({
    registerDraggableSplitTab: (_el: HTMLElement | null, args: Record<string, unknown>) => {
        mocks.registeredDrag = args;
        return mocks.cleanupDrag;
    },
}));

import { MainHeaderSplitControls, MainPaneDragHandle } from './MainHeaderSplitControls.web';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

function baseProps() {
    return {
        splitOpen: false,
        fusedHeader: false,
        mainPaneId: MAIN_SESSION_PANE_ID,
        paneWidth: 1200,
        compact: false,
        canSplitMore: true,
        isMaximized: false,
        isCollapseHost: false,
        canShowFilePanel: true,
        shortcutLabel: '⌥S',
        shortcutAria: 'Alt+S',
        onOpenSidebar: vi.fn(),
        onSplitHorizontal: vi.fn(),
        onSplitVertical: vi.fn(),
        onAddSideChatInMain: vi.fn(),
        onAddFilesInMain: vi.fn(),
        onAddCapabilitiesInMain: vi.fn(),
        onAddLinkedInMain: vi.fn(),
        onToggleMaximize: vi.fn(),
        onCollapseSplit: vi.fn(),
    };
}

describe('MainHeaderSplitControls (Scheme A fused main header)', () => {
    let container: HTMLDivElement;
    let root: Root;

    beforeEach(() => {
        mocks.registeredDrag = null;
        mocks.cleanupDrag.mockClear();
        container = document.createElement('div');
        document.body.appendChild(container);
        root = createRoot(container);
    });

    afterEach(() => {
        act(() => root.unmount());
        container.remove();
        document.body.innerHTML = '';
    });

    it('renders 1-click Sidebar entry and vertical split button when collapsed single-pane', () => {
        const props = baseProps();
        act(() => root.render(<MainHeaderSplitControls {...props} />));

        const sidebarBtn = document.querySelector('[data-testid="session-header-sidebar-toggle"]') as HTMLButtonElement;
        const vertBtn = document.querySelector('[data-testid="session-header-split-vertical"]') as HTMLButtonElement;
        expect(sidebarBtn).not.toBeNull();
        expect(sidebarBtn.getAttribute('aria-expanded')).toBe('false');
        expect(sidebarBtn.getAttribute('aria-keyshortcuts')).toBe('Alt+S');
        expect(vertBtn).not.toBeNull();

        act(() => sidebarBtn.click());
        expect(props.onOpenSidebar).toHaveBeenCalledTimes(1);

        act(() => vertBtn.click());
        expect(props.onSplitVertical).toHaveBeenCalledTimes(1);
    });

    it('renders inline split controls + portaled Add popover when splitOpen && fusedHeader, with Escape focus restore and outside pointerdown dismiss', () => {
        const props = { ...baseProps(), splitOpen: true, fusedHeader: true, paneWidth: 640, isCollapseHost: true };
        act(() => root.render(<MainHeaderSplitControls {...props} />));

        const addBtn = document.querySelector(`[data-testid="split-pane-add-${MAIN_SESSION_PANE_ID}"]`) as HTMLButtonElement;
        const hBtn = document.querySelector(`[data-testid="split-pane-horizontal-${MAIN_SESSION_PANE_ID}"]`) as HTMLButtonElement;
        const vBtn = document.querySelector(`[data-testid="split-pane-vertical-${MAIN_SESSION_PANE_ID}"]`) as HTMLButtonElement;
        const maxBtn = document.querySelector(`[data-testid="split-pane-maximize-${MAIN_SESSION_PANE_ID}"]`) as HTMLButtonElement;
        const colBtn = document.querySelector('[data-testid="sidechat-collapse-split"]') as HTMLButtonElement;

        expect(addBtn).not.toBeNull();
        expect(hBtn).not.toBeNull();
        expect(vBtn).not.toBeNull();
        expect(maxBtn).not.toBeNull();
        expect(colBtn).not.toBeNull();

        // Click '+' opens portaled menu; clicking '+' again closes cleanly (no reopen loop)
        act(() => addBtn.click());
        expect(document.querySelector(`[data-testid="split-pane-add-menu-${MAIN_SESSION_PANE_ID}"]`)).not.toBeNull();
        act(() => addBtn.click());
        expect(document.querySelector(`[data-testid="split-pane-add-menu-${MAIN_SESSION_PANE_ID}"]`)).toBeNull();

        // Escape closes menu and restores focus to trigger '+'
        act(() => addBtn.click());
        expect(document.querySelector(`[data-testid="split-pane-add-menu-${MAIN_SESSION_PANE_ID}"]`)).not.toBeNull();
        act(() => {
            document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        });
        expect(document.querySelector(`[data-testid="split-pane-add-menu-${MAIN_SESSION_PANE_ID}"]`)).toBeNull();
        expect(document.activeElement).toBe(addBtn);

        // Outside primary pointerdown closes menu without stealing focus from external button
        const outsideBtn = document.createElement('button');
        document.body.appendChild(outsideBtn);
        act(() => addBtn.click());
        act(() => {
            outsideBtn.focus();
            const ev = new MouseEvent('pointerdown', { bubbles: true, button: 0 });
            outsideBtn.dispatchEvent(ev);
        });
        expect(document.querySelector(`[data-testid="split-pane-add-menu-${MAIN_SESSION_PANE_ID}"]`)).toBeNull();
        expect(document.activeElement).toBe(outsideBtn);
        outsideBtn.remove();

        // Selecting Files from Add menu fires callback and closes menu
        act(() => addBtn.click());
        act(() => {
            (document.querySelector(`[data-testid="main-header-add-files-${MAIN_SESSION_PANE_ID}"]`) as HTMLButtonElement).click();
        });
        expect(props.onAddFilesInMain).toHaveBeenCalledWith('allFiles');
        expect(document.querySelector(`[data-testid="split-pane-add-menu-${MAIN_SESSION_PANE_ID}"]`)).toBeNull();

        // Direct split / maximize / collapse callbacks
        act(() => hBtn.click());
        act(() => vBtn.click());
        act(() => maxBtn.click());
        act(() => colBtn.click());
        expect(props.onSplitHorizontal).toHaveBeenCalledTimes(1);
        expect(props.onSplitVertical).toHaveBeenCalledTimes(1);
        expect(props.onToggleMaximize).toHaveBeenCalledTimes(1);
        expect(props.onCollapseSplit).toHaveBeenCalledTimes(1);
    });

    it('folds fused main actions into a compact overflow menu on narrow panes and yields to tab strip when fusedHeader is false', () => {
        const narrowProps = { ...baseProps(), splitOpen: true, fusedHeader: true, paneWidth: 360, canSplitMore: false };
        act(() => root.render(<MainHeaderSplitControls {...narrowProps} />));

        expect(document.querySelector(`[data-testid="split-pane-horizontal-${MAIN_SESSION_PANE_ID}"]`)).toBeNull();
        const moreBtn = document.querySelector(`[data-testid="split-pane-more-${MAIN_SESSION_PANE_ID}"]`) as HTMLButtonElement;
        expect(moreBtn).not.toBeNull();
        act(() => moreBtn.click());
        const splitHItem = document.querySelector(`[data-testid="split-pane-horizontal-${MAIN_SESSION_PANE_ID}"]`) as HTMLButtonElement;
        expect(splitHItem.disabled).toBe(true);

        // Multi-tab Main pane (fusedHeader=false) renders null so no duplicate split buttons appear
        act(() => root.render(<MainHeaderSplitControls {...narrowProps} fusedHeader={false} />));
        expect(document.querySelector('[data-testid="session-header-split-controls"]')).toBeNull();
    });

    it('registers MainPaneDragHandle with MAIN_SESSION_TAB_ID and semantic theme colors', () => {
        act(() => root.render(<MainPaneDragHandle parentRootId="parent-1" paneId={MAIN_SESSION_PANE_ID} />));
        expect(document.querySelector('[data-testid="main-pane-drag-handle"]')).not.toBeNull();
        expect(mocks.registeredDrag).toMatchObject({
            parentRootId: 'parent-1',
            tabId: MAIN_SESSION_TAB_ID,
            sourcePaneId: MAIN_SESSION_PANE_ID,
            previewSurface: '#1b1d24',
            previewTextColor: '#f5f6fa',
            previewBorderColor: '#6fa8dc',
        });
    });

    it('surfaces linked side chat count and active indicator on collapsed Sidebar button (normal & compact) and split Add menu', () => {
        const collapsedProps = {
            ...baseProps(),
            linkedSideChatCount: 2,
            hasActiveSideChat: true,
        };
        act(() => root.render(<MainHeaderSplitControls {...collapsedProps} />));

        const countBadge = document.querySelector('[data-testid="session-header-sidechat-count"]') as HTMLElement;
        expect(countBadge).not.toBeNull();
        expect(countBadge.textContent).toBe('2');
        expect(countBadge.getAttribute('data-active')).toBe('true');
        expect(document.querySelector('[data-testid="session-header-sidechat-active-dot"]')).not.toBeNull();

        // Compact header still retains the linked count badge so side chats stay visible
        act(() => root.render(<MainHeaderSplitControls {...collapsedProps} compact hasActiveSideChat={false} />));
        const compactBadge = document.querySelector('[data-testid="session-header-sidechat-count"]') as HTMLElement;
        expect(compactBadge).not.toBeNull();
        expect(compactBadge.textContent).toBe('2');
        expect(document.querySelector('[data-testid="session-header-sidechat-active-dot"]')).toBeNull();

        // Split-open '+' menu also surfaces the linked side chat count next to Linked Items
        act(() => root.render(<MainHeaderSplitControls {...collapsedProps} splitOpen fusedHeader paneWidth={640} />));
        const addBtn = document.querySelector(`[data-testid="split-pane-add-${MAIN_SESSION_PANE_ID}"]`) as HTMLButtonElement;
        act(() => addBtn.click());
        const linkedMenuBadge = document.querySelector(`[data-testid="main-header-add-linked-badge-${MAIN_SESSION_PANE_ID}"]`) as HTMLElement;
        expect(linkedMenuBadge).not.toBeNull();
        expect(linkedMenuBadge.textContent).toBe('2');
    });
});
