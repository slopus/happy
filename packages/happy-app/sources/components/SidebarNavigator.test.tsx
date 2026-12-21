import * as React from 'react';
import { act } from 'react';
import { Platform } from 'react-native';
import { useAndroidDrawerSwipeLock } from '@/hooks/useAndroidDrawerSwipeLock';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SidebarNavigator } from './SidebarNavigator';

// react-test-renderer does not publish TypeScript declarations with the package.
// @ts-expect-error The test only needs the small create/unmount surface typed below.
import TestRenderer from 'react-test-renderer';

const mocks = vi.hoisted(() => ({
    isAuthenticated: true,
    rightPanelActive: false,
    secondPanelActive: false,
    selectionMode: false,
    isTablet: true,
    isLandscape: false,
    orientationListener: null as null | (() => void),
    windowWidth: 1200,
    safeAreaInsets: { top: 0, right: 0, bottom: 0, left: 0 },
    clearSelection: vi.fn(),
    setZenMode: vi.fn(),
    setDesktopLeftSidebarCollapsed: vi.fn(),
    zenMode: false,
    desktopLeftSidebarCollapsed: false,
    pathname: '/',
    hovered: false,
    resizePanelBy: vi.fn(),
}));

vi.mock('@react-navigation/native', async () => ({ StackRouter: (await import('@react-navigation/routers')).StackRouter }));

vi.mock('@/auth/AuthContext', () => ({
    useAuth: () => ({ isAuthenticated: mocks.isAuthenticated }),
}));
vi.mock('@/utils/responsive', async () => {
    const ReactModule = await import('react');
    return ({
    useIsTablet: () => mocks.isTablet,
    useIsLandscape: () => ReactModule.useSyncExternalStore(
        listener => { mocks.orientationListener = listener; return () => { mocks.orientationListener = null; }; },
        () => mocks.isLandscape,
    ),
    useHeaderHeight: () => 48,
}); });
vi.mock('./SidebarView', () => ({ SidebarView: 'SidebarView' }));
vi.mock('./sessionActivity/GlobalSessionMonitor', () => ({
    GlobalSessionMonitor: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock('./ProjectFavoriteShortcuts', () => ({ ProjectFavoriteShortcuts: 'ProjectFavoriteShortcuts' }));
function PanelLock({ active }: { active: boolean }) {
    useAndroidDrawerSwipeLock(active);
    return null;
}
vi.mock('expo-router/drawer', () => ({
    Drawer: (props: any) => React.createElement('Drawer', props,
        <PanelLock active={mocks.rightPanelActive} />,
        <PanelLock active={mocks.secondPanelActive} />),
}));
vi.mock('expo-router', () => ({
    useRouter: () => ({
        back: vi.fn(),
        canGoBack: () => false,
    }),
    usePathname: () => mocks.pathname,
    useRootNavigationState: () => undefined,
}));
vi.mock('react-native', async () => {
    return {
        View: 'View',
        Text: 'Text',
        Pressable: 'Pressable',
        Platform: { OS: 'web' },
        BackHandler: { addEventListener: vi.fn() },
        useWindowDimensions: () => ({ width: mocks.windowWidth, height: 800 }),
    };
});
vi.mock('@/sync/storage', () => ({
    useLocalSetting: (key: string) => key === 'zenMode'
        ? mocks.zenMode
        : key === 'desktopLeftSidebarCollapsed'
            ? mocks.desktopLeftSidebarCollapsed
            : false,
    useLocalSettingMutable: (key: string) => key === 'zenMode'
        ? [mocks.zenMode, mocks.setZenMode]
        : [mocks.desktopLeftSidebarCollapsed, mocks.setDesktopLeftSidebarCollapsed],
}));
vi.mock('react-native-safe-area-context', () => ({
    useSafeAreaInsets: () => mocks.safeAreaInsets,
}));
vi.mock('expo-image', () => ({ Image: 'Image' }));
vi.mock('@expo/vector-icons', () => ({ Feather: 'Feather', Ionicons: 'Ionicons' }));
vi.mock('react-native-unistyles', () => ({
    useUnistyles: () => ({
        theme: {
            colors: {
                surface: '#111',
                groupped: { background: '#101010' },
                surfacePressed: '#222',
                surfaceSelected: '#444',
                divider: '#333',
                header: { background: '#182030', tint: '#fff' },
                textLink: '#88f',
                status: { connected: '#34a853' },
                text: '#fff',
                textSecondary: '#aaa',
            },
        },
    }),
    StyleSheet: {
        create: (factory: any) => factory({
            colors: {
                surface: '#111',
                groupped: { background: '#101010' },
                surfacePressed: '#222',
                surfaceSelected: '#444',
                divider: '#333',
                header: { background: '#182030', tint: '#fff' },
                textLink: '#88f',
                status: { connected: '#34a853' },
            },
        }),
    },
}));
vi.mock('@/text', () => ({ t: (key: string) => key }));
vi.mock('@/utils/isTauri', () => ({ isTauri: () => false }));
vi.mock('@/-session/sessionOverlayNav', () => {
    const useOverlayNav = Object.assign(
        (selector: (state: { canBack: boolean; canForward: boolean }) => unknown) => selector({
            canBack: false,
            canForward: false,
        }),
        {
            getState: () => ({
                back: () => false,
                forward: () => false,
            }),
        },
    );
    return { useOverlayNav };
});
vi.mock('@/hooks/useTauriZoom', () => ({ DEFAULT_APP_ZOOM: 1 }));
vi.mock('@/navigation/browserNavigation', () => ({
    canRouteForward: () => false,
    canUseRouteBack: () => false,
    getNavigatorCanGoBack: () => false,
}));
vi.mock('@/navigation/browserNavigationStore', () => {
    const state = {
        routeHistory: null,
        markRouteBack: vi.fn(),
        markRouteForward: vi.fn(),
    };
    const useBrowserNavigationStore = Object.assign(
        (selector: (value: typeof state) => unknown) => selector(state),
        { getState: () => state },
    );
    return { useBrowserNavigationStore };
});
vi.mock('@/hooks/useSessionSelection', () => ({
    useSessionSelection: (
        selector: (state: { active: boolean; clearSelection: () => void }) => unknown,
    ) => selector({ active: mocks.selectionMode, clearSelection: mocks.clearSelection }),
}));
vi.mock('./KeyboardShortcuts', () => ({
    KeyboardShortcutsProvider: ({ children }: { children: React.ReactNode }) => (
        React.createElement('KeyboardShortcutsProvider', null, children)
    ),
}));
vi.mock('@/hooks/useDesktopWorkspaceLayout', () => ({
    DesktopWorkspaceLayoutProvider: ({
        children,
        enabled,
    }: {
        children: React.ReactNode;
        enabled: boolean;
    }) => React.createElement('DesktopWorkspaceLayoutProvider', { enabled }, children),
    useDesktopWorkspaceLayout: () => ({
        enabled: mocks.isTablet,
        leftExpandedWidth: mocks.isTablet ? 360 : 0,
        leftPinned: mocks.isTablet && mocks.pathname !== '/projects' && !mocks.zenMode && !mocks.desktopLeftSidebarCollapsed,
        leftVisible: mocks.isTablet && !mocks.zenMode && (!mocks.desktopLeftSidebarCollapsed || mocks.hovered),
        leftMaximumWidth: 640,
        leftWidth: mocks.isTablet && !mocks.zenMode && !mocks.desktopLeftSidebarCollapsed ? 360 : 0,
        rightPanelAvailable: false,
        rightVisible: false,
        rightMaximumWidth: 0,
        rightWidth: 0,
        resizingSide: null,
        beginPanelResize: vi.fn(),
        continuePanelResize: vi.fn(),
        endPanelResize: vi.fn(),
        resizePanelBy: mocks.resizePanelBy,
        toggleLeftSidebar: () => mocks.setDesktopLeftSidebarCollapsed(!mocks.desktopLeftSidebarCollapsed),
        toggleRightSidebar: vi.fn(),
        setLeftSidebarHovered: vi.fn(),
        setLeftSidebarFocused: vi.fn(),
    }),
}));

describe('SidebarNavigator drawer behavior', () => {
    const originalConsoleError = console.error;
    let consoleErrorSpy: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
        (Platform as { OS: string }).OS = 'web';
        mocks.isAuthenticated = true;
        mocks.rightPanelActive = false;
        mocks.secondPanelActive = false;
        mocks.selectionMode = false;
        mocks.hovered = false;
        mocks.isTablet = true;
        mocks.isLandscape = false;
        mocks.windowWidth = 1200;
        mocks.safeAreaInsets = { top: 0, right: 0, bottom: 0, left: 0 };
        mocks.zenMode = false;
        mocks.desktopLeftSidebarCollapsed = false;
        mocks.pathname = '/';
        vi.clearAllMocks();
        (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation((...values: unknown[]) => {
            if (values[0] === 'react-test-renderer is deprecated. See https://react.dev/warnings/react-test-renderer') return;
            originalConsoleError(...values);
        });
    });

    afterEach(() => consoleErrorSpy.mockRestore());

    it.each([[320, 304], [390, 374], [480, 420]])('fits a %ipx phone without covering the dismiss edge', (width, drawerWidth) => {
        mocks.isTablet = false;
        mocks.windowWidth = width;
        let renderer: any;
        act(() => { renderer = TestRenderer.create(<SidebarNavigator />); });
        expect(renderer.root.findByType('Drawer').props.screenOptions.drawerStyle.width).toBe(drawerWidth);
        const closeDrawer = vi.fn();
        let content: any;
        act(() => { content = TestRenderer.create(renderer.root.findByType('Drawer').props.drawerContent({ navigation: { closeDrawer } })); });
        act(() => content.root.findByType('SidebarView').props.onCloseDrawer());
        expect(closeDrawer).toHaveBeenCalledOnce();
        act(() => content.unmount());
        act(() => renderer.unmount());
    });

    it('keeps the dismiss edge inside the native horizontal safe area', () => {
        (Platform as { OS: string }).OS = 'android';
        mocks.isTablet = false;
        mocks.windowWidth = 390;
        mocks.safeAreaInsets = { top: 0, right: 18, bottom: 0, left: 34 };
        let renderer: any;
        act(() => { renderer = TestRenderer.create(<SidebarNavigator />); });
        expect(renderer.root.findByType('Drawer').props.screenOptions.drawerStyle.width).toBe(322);
        act(() => renderer.unmount());
    });

    it('overlays the chat in native phone landscape and restores the portrait slide gesture', () => {
        (Platform as { OS: string }).OS = 'android';
        mocks.isTablet = false;
        mocks.isLandscape = true;
        mocks.windowWidth = 880;
        let renderer: any;
        act(() => { renderer = TestRenderer.create(<SidebarNavigator />); });
        let options = renderer.root.findByType('Drawer').props.screenOptions;
        expect(options.drawerType).toBe('front');
        expect(options.drawerStyle.width).toBe(420);
        expect(options.swipeEnabled).toBe(true);
        mocks.isLandscape = false;
        mocks.windowWidth = 390;
        act(() => { mocks.orientationListener?.(); });
        options = renderer.root.findByType('Drawer').props.screenOptions;
        expect(options.drawerType).toBe('slide');
        expect(options.drawerStyle.width).toBe(374);
        act(() => renderer.unmount());
    });

    it('mounts the shortcuts launcher inside the desktop workspace layout around navigator content', () => {
        let renderer: any;
        act(() => {
            renderer = TestRenderer.create(<SidebarNavigator />);
        });

        const layout = renderer.root.findByType('DesktopWorkspaceLayoutProvider');
        const shortcuts = layout.findByType('KeyboardShortcutsProvider');
        expect(layout.props.enabled).toBe(true);
        expect(shortcuts.findByType('Drawer')).toBeDefined();

        act(() => renderer.unmount());
    });

    it.each([
        { isTablet: true, expected: false, layout: 'desktop' },
        { isTablet: false, expected: true, layout: 'phone' },
    ])('sets closeDrawerOnNavigate to $expected for $layout layout', ({ isTablet, expected }) => {
        mocks.isTablet = isTablet;
        let renderer: any;

        act(() => {
            renderer = TestRenderer.create(<SidebarNavigator />);
        });

        const drawer = renderer.root.findByType('Drawer');
        const sidebar = drawer.props.drawerContent({ navigation: { closeDrawer: vi.fn() } }).props.children;
        expect(sidebar.props.closeDrawerOnNavigate).toBe(expected);
        expect(sidebar.props.desktopDensity).toBe(isTablet);
        expect(sidebar.props.desktopPrimaryNavigation).toBe(isTablet);
        act(() => renderer.unmount());
    });

    it('collapses the desktop sidebar without changing Zen mode', () => {
        let renderer: any;
        act(() => {
            renderer = TestRenderer.create(<SidebarNavigator />);
        });

        const drawer = renderer.root.findByType('Drawer');
        expect(drawer.props.screenOptions.drawerStyle.width).toBe(420);
        expect(renderer.root.findByProps({ 'data-testid': 'desktop-left-panel-resize-handle' }).props.style)
            .toMatchObject({ left: 420 });
        expect(renderer.root.findByProps({ testID: 'desktop-navigation-controls' }).parent.props.style.left).toBe(0);
        const sidebarToggle = renderer.root.findByProps({ testID: 'desktop-navigation-sidebar-button' });
        expect(sidebarToggle.props['aria-expanded']).toBe(true);
        expect(sidebarToggle.props.accessibilityState).toEqual({ expanded: true, selected: true });
        expect(sidebarToggle.props.accessibilityLabel).toBe('desktopWorkspace.unpinSessions');
        expect(sidebarToggle.props.style({ pressed: false })).toContainEqual(expect.objectContaining({ height: 40 }));
        expect(sidebarToggle.findByType('Feather').props.name).toBe('sidebar');

        act(() => sidebarToggle.props.onPress());
        expect(mocks.setDesktopLeftSidebarCollapsed).toHaveBeenCalledWith(true);
        expect(mocks.setZenMode).not.toHaveBeenCalled();

        act(() => renderer.unmount());
    });

    it('keeps the global toolbar in visual and keyboard order on the project route', () => {
        mocks.pathname = '/projects';
        let renderer: any;
        act(() => { renderer = TestRenderer.create(<SidebarNavigator />); });
        const bar = renderer.root.findByProps({ testID: 'desktop-global-navigation-bar' });
        expect(bar.props.style.backgroundColor).toBe('#182030');
        expect(bar.findAllByType('ProjectFavoriteShortcuts')).toHaveLength(1);
        expect(bar.findAllByType('Pressable').map((node: any) => node.props.testID)).toEqual([
            'desktop-navigation-back-button', 'desktop-navigation-forward-button',
            'desktop-navigation-sidebar-button', 'desktop-navigation-zen-button',
        ]);
        const toggle = bar.findByProps({ testID: 'desktop-navigation-sidebar-button' });
        expect(toggle.props.accessibilityLabel).toBe('desktopWorkspace.hideSessions');
        expect(toggle.props['aria-pressed']).toBe(true);
        act(() => renderer.unmount());
    });

    it('gives Bots the rail-only workspace and restores the previous pinned sidebar on Home', () => {
        mocks.pathname = '/bots';
        let renderer: any;
        act(() => { renderer = TestRenderer.create(<SidebarNavigator />); });
        const drawer = renderer.root.findByType('Drawer');
        expect(drawer.props.screenOptions.drawerStyle.width).toBe(60);
        const sidebar = drawer.props.drawerContent({ navigation: { closeDrawer: vi.fn() } }).props.children;
        expect(sidebar.props.desktopSecondaryVisible).toBe(false);
        expect(renderer.root.findAllByProps({ 'data-testid': 'desktop-left-panel-resize-handle' })).toHaveLength(0);
        expect(renderer.root.findAllByProps({ testID: 'desktop-navigation-sidebar-button' })).toHaveLength(0);
        act(() => renderer.unmount());
        mocks.pathname = '/';
        act(() => { renderer = TestRenderer.create(<SidebarNavigator />); });
        expect(renderer.root.findByType('Drawer').props.screenOptions.drawerStyle.width).toBe(420);
        expect(mocks.setDesktopLeftSidebarCollapsed).not.toHaveBeenCalled();
        act(() => renderer.unmount());
    });

    it('reveals an unpinned overlay without occupying chat width or selecting the pin button', () => {
        mocks.desktopLeftSidebarCollapsed = true;
        mocks.hovered = true;
        let renderer: any;
        act(() => { renderer = TestRenderer.create(<SidebarNavigator />); });
        expect(renderer.root.findByType('Drawer').props.screenOptions.drawerStyle.width).toBe(60);
        const toggle = renderer.root.findByProps({ testID: 'desktop-navigation-sidebar-button' });
        expect(toggle.props['aria-expanded']).toBe(true);
        expect(toggle.props['aria-pressed']).toBe(false);
        expect(toggle.props.accessibilityLabel).toBe('desktopWorkspace.pinSessions');
        const header = renderer.root.findByProps({ testID: 'desktop-navigation-controls' }).parent;
        expect(header.props.style.left).toBe(0);
        expect(header.props['aria-hidden']).toBe(false);
        expect(header.props.inert).toBeUndefined();
        const handle = renderer.root.findByProps({ 'data-testid': 'desktop-left-panel-resize-handle' });
        expect(handle.props['aria-valuenow']).toBe(360);
        act(() => handle.props.onKeyDown({ key: 'Home' }));
        expect(mocks.resizePanelBy).toHaveBeenLastCalledWith('left', handle.props['aria-valuemin'] - 360);
        act(() => handle.props.onKeyDown({ key: 'End' }));
        expect(mocks.resizePanelBy).toHaveBeenLastCalledWith('left', 640 - 360);
        act(() => toggle.props.onPress());
        expect(mocks.setDesktopLeftSidebarCollapsed).toHaveBeenCalledWith(false);
        act(() => renderer.unmount());
    });

    it('keeps the icon rail interactive while collapsing only the secondary panel', () => {
        mocks.desktopLeftSidebarCollapsed = true;
        let renderer: any;
        act(() => { renderer = TestRenderer.create(<SidebarNavigator />); });
        const drawer = renderer.root.findByType('Drawer');
        const content = drawer.props.drawerContent({ navigation: { closeDrawer: vi.fn() } });
        expect(drawer.props.screenOptions.drawerStyle.width).toBe(60);
        expect(content.props['aria-hidden']).toBe(false);
        expect(content.props.inert).toBeUndefined();
        expect(content.props.children.props.desktopSecondaryVisible).toBe(false);
        expect(content.props.children.props.desktopPrimaryNavigation).toBe(true);
        expect(renderer.root.findByProps({ testID: 'desktop-navigation-controls' }).parent.props.style.left).toBe(0);
        act(() => renderer.unmount());
    });

    it('keeps the Zen leaf green without swapping to a resize icon', () => {
        mocks.zenMode = true;
        let renderer: any;
        act(() => {
            renderer = TestRenderer.create(<SidebarNavigator />);
        });

        const zenToggle = renderer.root.findByProps({ testID: 'desktop-navigation-zen-button' });
        expect(zenToggle.props['aria-selected']).toBe(true);
        expect(zenToggle.props.accessibilityState).toEqual({ selected: true });
        expect(zenToggle.findAllByType('Text')).toHaveLength(0);
        expect(zenToggle.findByType('Ionicons').props.name).toBe('leaf-outline');
        expect(zenToggle.findByType('Ionicons').props.color).toBe('#34a853');
        act(() => zenToggle.props.onFocus());
        expect(renderer.root.findByProps({ testID: 'desktop-navigation-zen-tooltip' })).toBeDefined();

        act(() => zenToggle.props.onPress());
        expect(mocks.setZenMode).toHaveBeenCalledWith(false);
        expect(mocks.setDesktopLeftSidebarCollapsed).not.toHaveBeenCalled();

        act(() => renderer.unmount());
    });

    it('does not couple persistent desktop navigation to settings routes', () => {
        mocks.pathname = '/settings';
        let renderer: any;

        act(() => {
            renderer = TestRenderer.create(<SidebarNavigator />);
        });

        expect(renderer.root.findAllByProps({ testID: 'desktop-navigation-controls' })).toHaveLength(1);
        expect(renderer.root.findAllByProps({ 'data-testid': 'desktop-left-panel-resize-handle' })).toHaveLength(1);

        act(() => renderer.unmount());
    });

    it('keeps root drawer sibling routes lazy across desktop, phone, and unauthenticated modes', () => {
        for (const state of [
            { isAuthenticated: true, isTablet: true, windowWidth: 1440 },
            { isAuthenticated: true, isTablet: false, windowWidth: 390 },
            { isAuthenticated: false, isTablet: false, windowWidth: 390 },
        ]) {
            mocks.isAuthenticated = state.isAuthenticated;
            mocks.isTablet = state.isTablet;
            mocks.windowWidth = state.windowWidth;
            let renderer: any;
            act(() => {
                renderer = TestRenderer.create(<SidebarNavigator />);
            });
            expect(renderer.root.findByType('Drawer').props.screenOptions.lazy).toBe(true);
            act(() => renderer.unmount());
        }
        mocks.isAuthenticated = true;
    });
});


describe('Android drawer locking integration', () => {
    afterEach(() => {
        (Platform as { OS: string }).OS = 'web';
        mocks.rightPanelActive = false;
        mocks.secondPanelActive = false;
        mocks.selectionMode = false;
    });

    it.each(['android', 'ios', 'web'])('gates the actual navigator swipe option on %s', (os) => {
        (Platform as { OS: string }).OS = os;
        mocks.isTablet = false;
        mocks.windowWidth = 400;
        mocks.rightPanelActive = true;
        let renderer: any;
        act(() => { renderer = TestRenderer.create(<SidebarNavigator />); });
        const swipeEnabled = () => renderer.root.findByType('Drawer').props.screenOptions.swipeEnabled;
        expect(swipeEnabled()).toBe(os !== 'android');
        act(() => renderer.unmount());
        mocks.isAuthenticated = true;
    });
});
