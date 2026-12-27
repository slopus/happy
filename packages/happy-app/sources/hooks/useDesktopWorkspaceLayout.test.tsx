import { registerConversationPanelClose } from '@/navigation/conversationPanelNavigation';
import * as React from 'react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error react-test-renderer ships without declarations.
import TestRenderer from 'react-test-renderer';
import { useDesktopFileWorkspaceAvailable } from './useDesktopFileWorkspaceAvailable';
import { DesktopWorkspaceLayoutProvider, useDesktopWorkspaceLayout } from './useDesktopWorkspaceLayout';

const storage = vi.hoisted(() => ({
    values: {} as Record<string, boolean | number | string[]>,
    setters: {} as Record<string, (value: boolean | number | string[]) => void>,
    sessions: {} as Record<string, any>,
    modalBackgroundPath: undefined as string | undefined,
    writes: vi.fn(),
    pathname: '/',
    width: 1100,
}));
vi.mock('react-native', () => ({ Platform: { OS: 'web' }, useWindowDimensions: () => ({ width: storage.width, height: 900 }) }));
vi.mock('expo-router', () => ({ usePathname: () => storage.pathname, useRootNavigationState: () => undefined }));
vi.mock('@/navigation/desktopModalRouter', () => ({ getDesktopModalBackgroundPath: () => storage.modalBackgroundPath }));
vi.mock('@/hooks/useGlobalKeyboard', () => ({ useGlobalKeyboard: vi.fn() }));
vi.mock('@/utils/platform', () => ({ isRunningOnMac: () => false }));
vi.mock('@/sync/storage', async () => {
    const React = await import('react');
    return {
        storage: {
            getState: () => ({
                localSettings: {
                    desktopSessionRightPanelExpanded: storage.values.desktopSessionRightPanelExpanded,
                },
                sessions: storage.sessions,
            }),
        },
        useLocalSettingMutable: (key: string) => {
            const [value, setValue] = React.useState(storage.values[key]);
            const write = React.useCallback((next: boolean | number | string[]) => {
                storage.values[key] = next;
                storage.writes(key, next);
                setValue(next);
            }, [key]);
            storage.setters[key] = write;
            return [value, write];
        },
    };
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('desktop workspace sidebar integration', () => {
    let renderer: any;
    let layout: ReturnType<typeof useDesktopWorkspaceLayout>;
    let fileAvailable = false;
    function Consumer() { layout = useDesktopWorkspaceLayout(); fileAvailable = useDesktopFileWorkspaceAvailable(); return null; }
    function mount() {
        act(() => { renderer = TestRenderer.create(<DesktopWorkspaceLayoutProvider enabled><Consumer /></DesktopWorkspaceLayoutProvider>); });
    }
    beforeEach(() => {
        vi.useFakeTimers();
        storage.pathname = '/'; storage.width = 1100;
        storage.sessions = {};
        storage.modalBackgroundPath = undefined;
        storage.writes.mockClear();
        storage.values = {
            desktopLeftSidebarCollapsed: true,
            desktopRightPanelCollapsed: false,
            desktopSessionRightPanelExpanded: [],
            desktopLeftSidebarWidth: 360,
            desktopRightPanelWidth: 320,
        };
        mount();
    });
    afterEach(() => { act(() => renderer.unmount()); vi.useRealTimers(); });

    it.each(['/session/s/file', '/session/s/files'])('can hand files back to the desktop workspace from %s even without a right panel on that route', pathname => {
        act(() => renderer.unmount()); storage.pathname = pathname; mount();
        expect(layout.rightPanelAvailable).toBe(false);
        expect(fileAvailable).toBe(true);
    });

    it.each([
        { collapsed: false }, { collapsed: true },
    ])('lets a temporary conversation inspector consume the global right-panel toggle without writing preferences ($collapsed)', ({ collapsed }) => {
        act(() => { storage.setters.desktopRightPanelCollapsed(collapsed); });
        storage.writes.mockClear();
        const close = vi.fn(); const unregister = registerConversationPanelClose({}, close);
        act(() => layout.toggleRightSidebar());
        expect(close).toHaveBeenCalledOnce(); expect(storage.writes).not.toHaveBeenCalled();
        expect(storage.values.desktopRightPanelCollapsed).toBe(collapsed);
        unregister();
        act(() => layout.toggleRightSidebar());
        expect(storage.writes).toHaveBeenCalled();
    });

    it('does not hand narrow-screen file routes to the desktop workspace', () => {
        act(() => renderer.unmount()); storage.pathname = '/session/s/file'; storage.width = 700; mount();
        expect(fileAvailable).toBe(false);
    });

    it('grows the unpinned overlay with keyboard and pointer at 1100px without shrinking chat or the right panel', () => {
        act(() => layout.setLeftSidebarHovered(true));
        expect(layout.leftExpandedWidth).toBe(360);
        expect(layout.leftMaximumWidth).toBe(480);
        expect(layout.rightWidth).toBe(320);
        expect(layout.leftWidth).toBe(0);
        act(() => layout.resizePanelBy('left', 16));
        expect(layout.leftExpandedWidth).toBe(376);
        act(() => layout.beginPanelResize('left', 436));
        act(() => layout.continuePanelResize(460));
        expect(layout.leftExpandedWidth).toBe(400);
        expect(layout.rightWidth).toBe(320);
        expect(layout.leftWidth).toBe(0);
        act(() => layout.endPanelResize());
        expect(storage.values.desktopLeftSidebarWidth).toBe(400);
        expect(storage.values.desktopLeftSidebarCollapsed).toBe(true);
    });

    it('reserves both outer gutters before allocating panels in a constrained desktop', () => {
        act(() => layout.toggleLeftSidebar());
        expect(layout.leftWidth + layout.rightWidth + 60 + 2 * 10 + 480).toBe(storage.width);
        act(() => layout.resizePanelBy('left', 100));
        expect(layout.leftWidth + layout.rightWidth + 60 + 2 * 10 + 480).toBe(storage.width);
    });

    it('unpin dismisses immediately even while pointer or keyboard focus remains engaged', () => {
        act(() => layout.toggleLeftSidebar());
        act(() => layout.setLeftSidebarHovered(true));
        act(() => layout.setLeftSidebarFocused(true));
        act(() => layout.toggleLeftSidebar());
        expect(layout.leftPinned).toBe(false);
        expect(layout.leftVisible).toBe(false);
        act(() => vi.advanceTimersByTime(1000));
        expect(layout.leftVisible).toBe(false);
        act(() => layout.setLeftSidebarHovered(false));
        act(() => layout.setLeftSidebarFocused(false));
        expect(layout.leftVisible).toBe(false);
        act(() => layout.setLeftSidebarHovered(true));
        expect(layout.leftVisible).toBe(true);
    });

    it('unpin ends a live left resize instead of reopening the dismissed sidebar', () => {
        act(() => layout.toggleLeftSidebar());
        act(() => layout.beginPanelResize('left', 300));
        act(() => layout.continuePanelResize(320));
        expect(layout.resizingSide).toBe('left');
        act(() => layout.toggleLeftSidebar());
        expect(layout.leftVisible).toBe(false);
        expect(layout.resizingSide).toBe(null);
        act(() => vi.advanceTimersByTime(1000));
        expect(layout.leftVisible).toBe(false);
    });

    it('writes pin intent, survives remount, and never persists hover or focus reveal', () => {
        act(() => layout.setLeftSidebarHovered(true));
        act(() => layout.setLeftSidebarFocused(true));
        expect(storage.writes).not.toHaveBeenCalled();
        act(() => layout.toggleLeftSidebar());
        expect(storage.writes).toHaveBeenCalledWith('desktopLeftSidebarCollapsed', false);
        expect(layout.leftPinned).toBe(true);
        act(() => renderer.unmount());
        mount();
        expect(layout.leftPinned).toBe(true);
        expect(layout.leftVisible).toBe(true);
        expect(layout.leftWidth).toBeGreaterThan(0);
        act(() => layout.toggleLeftSidebar());
        expect(layout.leftPinned).toBe(false);
        expect(layout.leftVisible).toBe(false);
        act(() => vi.advanceTimersByTime(220));
        expect(layout.leftVisible).toBe(false);
        expect(storage.values.desktopLeftSidebarCollapsed).toBe(true);
    });
    it('opens the project route session sidebar on demand without reserving space or changing the saved pin', () => {
        act(() => renderer.unmount()); storage.pathname = '/projects'; mount();
        expect(layout.leftVisible).toBe(false);
        act(() => layout.toggleLeftSidebar());
        expect(layout.leftVisible).toBe(true);
        expect(layout.leftPinned).toBe(false);
        expect(layout.leftWidth).toBe(0);
        expect(storage.values.desktopLeftSidebarCollapsed).toBe(true);
        act(() => layout.toggleLeftSidebar());
        expect(layout.leftVisible).toBe(false);
    });

    it('lets Side Chat drag freely past 50/50 and resets cleanly to 50/50 on double-click reset', () => {
        act(() => renderer.unmount());
        storage.width = 1440;
        mount();
        act(() => layout.setWideRightPanel(true));
        expect(layout.wideRightPanel).toBe(true);
        expect(layout.rightMaximumWidth).toBeGreaterThan(700);

        const startWidth = layout.rightWidth;
        act(() => layout.beginPanelResize('right', 900));
        act(() => layout.continuePanelResize(650));
        expect(layout.rightWidth).toBe(startWidth + 250);
        act(() => layout.endPanelResize());

        act(() => layout.resetWideRightPanelWidth());
        // layoutWindowWidth = 1440 - (60 + 20) = 1360; Web right pane includes 10px outer gap,
        // so rightWidth = (1360 + 10) / 2 = 685 -> main = 675, visible right card = 675 (exact 50/50).
        expect(layout.rightWidth).toBe(685);
    });

    it('holds the compressed left width during drag and achieves exact 50/50 reset on constrained viewports (V2R1-P2-4)', () => {
        act(() => renderer.unmount());
        storage.width = 1100;
        storage.values.desktopLeftSidebarCollapsed = false;
        storage.values.desktopLeftSidebarWidth = 360;
        mount();
        act(() => layout.setWideRightPanel(true));
        // Push wide right width to max so both left (360) and right are compressed:
        // layoutWindowWidth = 1020, mainMinWidth = 340 -> availableForPanels = 680.
        act(() => layout.resizePanelBy('right', 400));
        const compressedLeft = layout.leftWidth;
        const compressedRight = layout.rightWidth;
        expect(compressedLeft + compressedRight).toBeLessThanOrEqual(680);

        // Dragging right divider by -1px moves right edge by exactly 1px without reapportionment jump
        act(() => layout.beginPanelResize('right', 700));
        act(() => layout.continuePanelResize(701));
        expect(layout.leftWidth).toBe(compressedLeft);
        expect(layout.rightWidth).toBe(compressedRight - 1);
        act(() => layout.endPanelResize());
        expect(layout.leftWidth).toBe(compressedLeft);
        expect(layout.rightWidth).toBe(compressedRight - 1);

        // Double-click reset centers Main and Right card cleanly accounting for the 10px Web outer gap
        act(() => layout.resetWideRightPanelWidth());
        const stageWidth = (1100 - 80) - layout.leftWidth;
        const mainWidth = stageWidth - layout.rightWidth;
        const visibleRightCard = layout.rightWidth - 10;
        expect(Math.abs(mainWidth - visibleRightCard)).toBeLessThanOrEqual(1);
    });

    it('does not shift compressed panels on pointerdown before motion or persist on zero-motion release (V2R2-P2-1)', () => {
        act(() => renderer.unmount());
        const store = new Map<string, string>([['paws.desktopWideRightPanelWidth', '680']]);
        const prevWindow = (globalThis as any).window;
        (globalThis as any).window = {
            localStorage: {
                getItem: (k: string) => store.get(k) ?? null,
                setItem: (k: string, v: string) => { store.set(k, v); },
            },
        };
        try {
            storage.width = 1100;
            storage.values.desktopLeftSidebarCollapsed = false;
            storage.values.desktopLeftSidebarWidth = 360;
            mount();
            act(() => layout.setWideRightPanel(true));
            expect(layout.leftWidth).toBe(282);
            expect(layout.rightWidth).toBe(398);

            // pointerdown without moving must NOT shift 282/398 -> 261/419
            act(() => layout.beginPanelResize('right', 700));
            expect(layout.leftWidth).toBe(282);
            expect(layout.rightWidth).toBe(398);

            // Zero-motion pointerup restores requested widths and persists NOTHING
            act(() => layout.endPanelResize());
            expect(storage.values.desktopLeftSidebarWidth).toBe(360);
            expect(store.get('paws.desktopWideRightPanelWidth')).toBe('680');
            expect(layout.leftWidth).toBe(282);
            expect(layout.rightWidth).toBe(398);
        } finally {
            (globalThis as any).window = prevWindow;
        }
    });

    it('defaults fresh sessions to collapsed even when Home right panel is expanded and remembers expansion per session', () => {
        act(() => renderer.unmount());
        storage.pathname = '/session/s1';
        storage.values.desktopRightPanelCollapsed = false;
        storage.values.desktopSessionRightPanelExpanded = [];
        storage.writes.mockClear();
        mount();

        expect(layout.rightPanelAvailable).toBe(true);
        expect(layout.rightVisible).toBe(false);
        expect(layout.rightWidth).toBe(0);

        act(() => layout.toggleRightSidebar());
        expect(layout.rightVisible).toBe(true);
        expect(storage.values.desktopSessionRightPanelExpanded).toEqual(['s1']);
        expect(storage.writes).toHaveBeenCalledWith('desktopSessionRightPanelExpanded', ['s1']);
        expect(storage.writes).not.toHaveBeenCalledWith('desktopRightPanelCollapsed', expect.anything());

        // Switching routes in place on the mounted root provider keeps s2 collapsed without losing s1's memory.
        storage.pathname = '/session/s2';
        act(() => { renderer.update(<DesktopWorkspaceLayoutProvider enabled><Consumer /></DesktopWorkspaceLayoutProvider>); });
        expect(layout.rightVisible).toBe(false);

        // Returning to s1 restores its remembered expanded state.
        storage.pathname = '/session/s1';
        act(() => { renderer.update(<DesktopWorkspaceLayoutProvider enabled><Consumer /></DesktopWorkspaceLayoutProvider>); });
        expect(layout.rightVisible).toBe(true);

        // External store writes (e.g. SessionView adding another session before provider re-renders)
        // are read live on toggleRightSidebar so concurrent updates are never dropped.
        storage.values.desktopSessionRightPanelExpanded = ['s-other', 's1'];
        act(() => layout.toggleRightSidebar());
        expect(layout.rightVisible).toBe(false);
        expect(storage.values.desktopSessionRightPanelExpanded).toEqual(['s-other']);

        // Non-conversation session routes like /session/recent must never expose or persist a right panel.
        storage.pathname = '/session/recent';
        act(() => { renderer.update(<DesktopWorkspaceLayoutProvider enabled><Consumer /></DesktopWorkspaceLayoutProvider>); });
        expect(layout.rightPanelAvailable).toBe(false);
        expect(layout.rightVisible).toBe(false);
    });

    it('maps continuation child routes to their conversation root across modal blur and pre-registration validation', () => {
        act(() => renderer.unmount());
        storage.pathname = '/session/child-exec-2';
        storage.values.desktopSessionRightPanelExpanded = ['root-1'];
        // Before SessionViewContent registers a scope (e.g. during guardedConversation validation),
        // storage session metadata still resolves child-exec-2 to root-1.
        storage.sessions = {
            'child-exec-2': { id: 'child-exec-2', metadata: { conversationRootSessionId: 'root-1' } },
        };
        mount();
        expect(layout.rightVisible).toBe(true);

        // Clearing metadata fallback still keeps root-1 resolved via mounted scope registration,
        // including while a desktop modal blurs the underlying SessionView (`focused: false`).
        storage.sessions = {};
        let cleanupFirst: (() => void) | undefined;
        let cleanupSecond: (() => void) | undefined;
        act(() => {
            cleanupFirst = layout.registerRightPanelSessionScope({
                routeSessionId: 'child-exec-2',
                sessionId: 'child-exec-2',
                sessionRootId: 'root-1',
                focused: false,
            });
        });
        storage.pathname = '/settings';
        storage.modalBackgroundPath = '/session/child-exec-2';
        act(() => { renderer.update(<DesktopWorkspaceLayoutProvider enabled><Consumer /></DesktopWorkspaceLayoutProvider>); });
        expect(layout.rightVisible).toBe(true);

        // Replacing registration then invoking stale cleanup must not wipe the newer scope.
        act(() => {
            cleanupSecond = layout.registerRightPanelSessionScope({
                routeSessionId: 'child-exec-2',
                sessionId: 'child-exec-2',
                sessionRootId: 'root-1',
                focused: true,
            });
        });
        act(() => cleanupFirst?.());
        expect(layout.rightVisible).toBe(true);

        // Toggling via shortcut updates root-1 rather than child-exec-2.
        act(() => layout.toggleRightSidebar());
        expect(storage.values.desktopSessionRightPanelExpanded).toEqual([]);
        expect(layout.rightVisible).toBe(false);

        act(() => cleanupSecond?.());
    });

    it('lets a temporary conversation inspector consume the shortcut on a session route without writing per-session state', () => {
        act(() => renderer.unmount());
        storage.pathname = '/session/s1';
        storage.values.desktopSessionRightPanelExpanded = [];
        storage.writes.mockClear();
        mount();

        const close = vi.fn();
        const unregister = registerConversationPanelClose({}, close);
        act(() => layout.toggleRightSidebar());
        expect(close).toHaveBeenCalledOnce();
        expect(storage.writes).not.toHaveBeenCalled();
        expect(storage.values.desktopSessionRightPanelExpanded).toEqual([]);
        unregister();
    });
});
