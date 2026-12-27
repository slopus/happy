import { describe, expect, it } from 'vitest';
import {
    DESKTOP_LEFT_PANEL_MAX_WIDTH,
    DESKTOP_MAIN_MIN_WIDTH,
    DESKTOP_RIGHT_PANEL_MAX_WIDTH,
    DESKTOP_WIDE_MAIN_MIN_WIDTH,
    getDesktopPanelResizeWidth,
    getDesktopPanelShortcutPresentation,
    getDesktopRightPanelSessionIdFromPathname,
    getDesktopSidebarWidth,
    getDesktopRightPanelWidth,
    getDesktopRightPanelPresentation,
    getResponsiveRightPanelMode,
    isDesktopRightPanelAvailable,
    shouldUseCompactSessionHeader,
    getPersistentHeaderPointerEvents,
    getPersistentHeaderContentInset,
    getPersistentNavigationControlsWidth,
    getDesktopWorkspacePanelWidths,
    getWideDesktopRightPanelMaxWidth,
    isDesktopRightPanelRoute,
    PERSISTENT_NAVIGATION_DESKTOP_CONTROLS_WIDTH,
    supportsDesktopComposerModeSelector,
} from './desktopNavigationLayout';

describe('desktopNavigationLayout', () => {
    it.each([
        { width: 390, expected: 'edge-handle' },
        { width: 500, expected: 'edge-handle' },
        { width: 799, expected: 'edge-handle' },
        { width: 800, expected: 'drawer-toggle' },
        { width: 1024, expected: 'drawer-toggle' },
        { width: 1280, expected: 'persistent' },
        { width: 1440, expected: 'persistent' },
        { width: 1920, expected: 'persistent' },
    ] as const)('uses $expected right-panel access at $width px', ({ width, expected }) => {
        expect(getResponsiveRightPanelMode(width)).toBe(expected);
    });

    it.each([
        { isWeb: true, windowWidth: 799, expected: false },
        { isWeb: true, windowWidth: 800, expected: true },
        { isWeb: false, windowWidth: 1280, expected: false },
    ])('shows desktop composer modes=$expected for web=$isWeb at $windowWidth px', ({ isWeb, windowWidth, expected }) => {
        expect(supportsDesktopComposerModeSelector({ isWeb, windowWidth })).toBe(expected);
    });

    it.each([
        { width: 799, expected: 0 },
        { width: 800, expected: 250 },
        { width: 1280, expected: 360 },
        { width: 1600, expected: 360 },
    ])('calculates the desktop sidebar width at $width px', ({ width, expected }) => {
        expect(getDesktopSidebarWidth(width)).toBe(expected);
    });

    it.each([
        { width: 1099, expected: 0 },
        { width: 1100, expected: 280 },
        { width: 1280, expected: 307 },
        { width: 1500, expected: 360 },
    ])('calculates a compact desktop right panel width at $width px', ({ width, expected }) => {
        expect(getDesktopRightPanelWidth(width)).toBe(expected);
    });

    it('keeps the middle workspace at its minimum while fitting both requested panel widths', () => {
        const widths = getDesktopWorkspacePanelWidths({
            leftVisible: true,
            requestedLeftWidth: 640,
            requestedRightWidth: 640,
            rightVisible: true,
            windowWidth: 1280,
        });

        expect(widths.left + widths.main + widths.right).toBe(1280);
        expect(widths.main).toBe(DESKTOP_MAIN_MIN_WIDTH);
        expect(widths.left).toBeGreaterThanOrEqual(250);
        expect(widths.right).toBeGreaterThanOrEqual(280);
    });

    it('reserves the fixed primary navigation width before sizing the resizable side panels', () => {
        const widths = getDesktopWorkspacePanelWidths({
            leftVisible: true,
            requestedLeftWidth: 480,
            requestedRightWidth: 480,
            reservedWidth: 60,
            rightVisible: true,
            windowWidth: 1280,
        } as any);

        expect(widths.left + widths.main + widths.right).toBe(1220);
        expect(widths.main).toBe(DESKTOP_MAIN_MIN_WIDTH);
    });

    it('caps one visible panel when the opposite panel is hidden', () => {
        expect(getDesktopWorkspacePanelWidths({
            leftVisible: true,
            requestedLeftWidth: 640,
            requestedRightWidth: 640,
            rightVisible: false,
            windowWidth: 1280,
        })).toEqual({
            left: DESKTOP_LEFT_PANEL_MAX_WIDTH,
            main: 1280 - DESKTOP_LEFT_PANEL_MAX_WIDTH,
            right: 0,
        });
    });

    it('clamps the actively resized panel to its fixed maximum and the available workspace', () => {
        expect(getDesktopPanelResizeWidth({
            desiredWidth: 900,
            oppositePanelVisible: true,
            oppositePanelWidth: 320,
            side: 'left',
            windowWidth: 1280,
        })).toBe(480);
        expect(getDesktopPanelResizeWidth({
            desiredWidth: 900,
            oppositePanelVisible: false,
            oppositePanelWidth: 320,
            side: 'left',
            windowWidth: 1280,
        })).toBe(DESKTOP_LEFT_PANEL_MAX_WIDTH);
        expect(getDesktopPanelResizeWidth({
            desiredWidth: 1500,
            oppositePanelVisible: true,
            oppositePanelWidth: 320,
            side: 'left',
            windowWidth: 1920,
        })).toBe(DESKTOP_LEFT_PANEL_MAX_WIDTH);
        expect(getDesktopPanelResizeWidth({
            desiredWidth: 1500,
            oppositePanelVisible: false,
            oppositePanelWidth: 360,
            side: 'right',
            windowWidth: 1920,
        })).toBe(DESKTOP_RIGHT_PANEL_MAX_WIDTH);
    });

    it('renders platform-correct shortcut hints and ARIA tokens', () => {
        expect(getDesktopPanelShortcutPresentation('MacIntel')).toEqual({
            leftAria: 'Meta+B',
            leftLabel: '⌘B',
            rightAria: 'Alt+Meta+B',
            rightLabel: '⌥⌘B',
        });
        expect(getDesktopPanelShortcutPresentation('Win32')).toEqual({
            leftAria: 'Control+B',
            leftLabel: 'Ctrl+B',
            rightAria: 'Alt+Control+B',
            rightLabel: 'Alt+Ctrl+B',
        });
    });

    it.each([
        ['/', true],
        ['/?foo=bar', true],
        ['/new', true],
        ['/projects', true],
        ['/session/abc', true],
        ['/session/abc/', true],
        ['/session/abc?openFile=x#top', true],
        ['/session/search', false],
        ['/session/recent', false],
        ['/session/%73earch', false],
        ['/session/%72ecent', false],
        ['/session/abc/info', false],
        ['/settings', false],
    ] as const)('resolves right-panel support for route %s', (pathname, expected) => {
        expect(isDesktopRightPanelRoute(pathname)).toBe(expected);
    });

    it('only enables the persistent right panel for supported wide desktop layouts', () => {
        expect(isDesktopRightPanelAvailable({
            isTablet: true,
            supportsPersistentPanel: true,
            windowWidth: 1100,
        })).toBe(true);
        expect(isDesktopRightPanelAvailable({
            isTablet: true,
            supportsPersistentPanel: true,
            windowWidth: 1099,
        })).toBe(false);
        expect(isDesktopRightPanelAvailable({
            isTablet: false,
            supportsPersistentPanel: true,
            windowWidth: 1440,
        })).toBe(false);
        expect(isDesktopRightPanelAvailable({
            isTablet: true,
            supportsPersistentPanel: false,
            windowWidth: 1440,
        })).toBe(false);
    });

    it.each([
        { isTablet: true, width: 1179, expected: true },
        { isTablet: true, width: 1180, expected: false },
        { isTablet: false, width: 1100, expected: false },
    ])('sets compact session metadata to $expected at $width px', ({ isTablet, width, expected }) => {
        expect(shouldUseCompactSessionHeader({ isTablet, windowWidth: width })).toBe(expected);
    });

    it.each([
        { available: false, collapsed: false, expected: 'unavailable' },
        { available: true, collapsed: true, expected: 'collapsed' },
        { available: true, collapsed: false, expected: 'expanded' },
    ] as const)(
        'resolves $expected for available=$available collapsed=$collapsed',
        ({ available, collapsed, expected }) => {
            expect(getDesktopRightPanelPresentation({
                available,
                collapsed,
            })).toBe(expected);
        },
    );

    it('calculates the rendered controls width from the real button geometry', () => {
        expect(getPersistentNavigationControlsWidth(4)).toBe(172);
        expect(getPersistentNavigationControlsWidth(3)).toBe(128);
    });

    it.each([
        { isWeb: true, inTauri: false, expected: 'none' },
        { isWeb: true, inTauri: true, expected: 'box-none' },
        { isWeb: false, inTauri: false, expected: 'box-none' },
    ] as const)(
        'uses $expected pointer events for isWeb=$isWeb, inTauri=$inTauri',
        ({ isWeb, inTauri, expected }) => {
            expect(getPersistentHeaderPointerEvents({ isWeb, inTauri })).toBe(expected);
        },
    );

    it.each([
        { width: 800, expected: 194 },
        { width: 1280, expected: 134 },
        { width: 1470, expected: 39 },
    ])('only reserves the Web header area that overlaps at $width px', ({ width, expected }) => {
        expect(getPersistentHeaderContentInset({
            windowWidth: width,
            headerMaxWidth: 800,
            headerHorizontalPadding: 16,
            buttonCount: 4,
            targetHitSlop: 8,
        })).toBe(expected);
    });

    it('calculates the header inset against the full viewport with the sidebar hidden', () => {
        expect(getPersistentHeaderContentInset({
            windowWidth: 1280,
            headerMaxWidth: Number.POSITIVE_INFINITY,
            headerHorizontalPadding: 16,
            sidebarVisible: false,
            buttonCount: 4,
            targetHitSlop: 8,
        })).toBe(194);
    });

    it('uses the exact width for labeled desktop controls', () => {
        expect(getPersistentHeaderContentInset({
            windowWidth: 1280,
            headerMaxWidth: Number.POSITIVE_INFINITY,
            headerHorizontalPadding: 16,
            sidebarVisible: false,
            buttonCount: 3,
            controlsWidth: PERSISTENT_NAVIGATION_DESKTOP_CONTROLS_WIDTH,
            targetHitSlop: 8,
        })).toBe(150);
    });

    it('uses a resized sidebar width when protecting header controls', () => {
        expect(getPersistentHeaderContentInset({
            windowWidth: 1280,
            headerMaxWidth: 800,
            headerHorizontalPadding: 16,
            sidebarVisible: true,
            sidebarWidth: 480,
            buttonCount: 3,
            controlsWidth: PERSISTENT_NAVIGATION_DESKTOP_CONTROLS_WIDTH,
            targetHitSlop: 8,
        })).toBe(150);
    });

    it('uses the actual chat width when a document shares a wide desktop', () => {
        expect(getPersistentHeaderContentInset({
            windowWidth: 2560,
            mainContentWidth: 800,
            headerMaxWidth: 800,
            headerHorizontalPadding: 16,
            controlStartPadding: 16,
            buttonCount: 4,
            targetHitSlop: 8,
        })).toBe(210);
    });

    it('reserves navigation space when the desktop file panel narrows the session header', () => {
        expect(getPersistentHeaderContentInset({
            windowWidth: 1470,
            headerMaxWidth: 800,
            headerHorizontalPadding: 16,
            rightPanelWidth: 360,
            controlStartPadding: 16,
            buttonCount: 4,
            targetHitSlop: 8,
        })).toBe(210);
    });

    it('allows wider right-panel resize when Side Chat mode supplies rightMaxWidth while preserving main min width', () => {
        const wideMax = getWideDesktopRightPanelMaxWidth(1440);
        expect(wideMax).toBeGreaterThan(DESKTOP_RIGHT_PANEL_MAX_WIDTH);
        expect(getDesktopPanelResizeWidth({
            desiredWidth: 1200,
            oppositePanelVisible: false,
            oppositePanelWidth: 0,
            rightMaxWidth: wideMax,
            side: 'right',
            windowWidth: 1440,
        })).toBe(wideMax);
        const widths = getDesktopWorkspacePanelWidths({
            leftVisible: false,
            requestedLeftWidth: 320,
            requestedRightWidth: wideMax,
            rightMaxWidth: wideMax,
            rightVisible: true,
            windowWidth: 1440,
        });
        expect(widths.right).toBe(wideMax);
        expect(widths.main).toBeGreaterThanOrEqual(DESKTOP_MAIN_MIN_WIDTH);

        const splitWideMax = getWideDesktopRightPanelMaxWidth(1360, DESKTOP_WIDE_MAIN_MIN_WIDTH);
        expect(splitWideMax).toBeGreaterThanOrEqual(700);
        const dragged = getDesktopPanelResizeWidth({
            desiredWidth: 760,
            mainMinWidth: DESKTOP_WIDE_MAIN_MIN_WIDTH,
            oppositePanelVisible: true,
            oppositePanelWidth: 300,
            rightMaxWidth: splitWideMax,
            side: 'right',
            windowWidth: 1360,
        });
        expect(dragged).toBe(720);
    });

    it('extracts session IDs only from direct session conversation routes', () => {
        expect(getDesktopRightPanelSessionIdFromPathname('/session/abc-123')).toBe('abc-123');
        expect(getDesktopRightPanelSessionIdFromPathname('/session/abc-123/')).toBe('abc-123');
        expect(getDesktopRightPanelSessionIdFromPathname('/session/abc-123?openFile=README.md#L1')).toBe('abc-123');
        expect(getDesktopRightPanelSessionIdFromPathname('/session/a%2Fb')).toBe('a/b');
        expect(getDesktopRightPanelSessionIdFromPathname('/session/search')).toBeNull();
        expect(getDesktopRightPanelSessionIdFromPathname('/session/recent')).toBeNull();
        expect(getDesktopRightPanelSessionIdFromPathname('/session/%73earch')).toBeNull();
        expect(getDesktopRightPanelSessionIdFromPathname('/session/%72ecent')).toBeNull();
        expect(getDesktopRightPanelSessionIdFromPathname('/session/abc/files')).toBeNull();
        expect(getDesktopRightPanelSessionIdFromPathname('/session/abc/file')).toBeNull();
        expect(getDesktopRightPanelSessionIdFromPathname('/')).toBeNull();
        expect(getDesktopRightPanelSessionIdFromPathname('/new')).toBeNull();
        expect(getDesktopRightPanelSessionIdFromPathname('/projects')).toBeNull();
    });
});
