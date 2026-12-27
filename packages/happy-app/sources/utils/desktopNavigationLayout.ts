export const DESKTOP_WORKSPACE_OUTER_GAP = 10;
export const WEB_TABLET_MIN_WIDTH = 800;
export const DESKTOP_RIGHT_PANEL_MIN_WINDOW_WIDTH = 1100;
export const DESKTOP_SESSION_HEADER_COMPACT_WINDOW_WIDTH = 1180;
export const DESKTOP_MAIN_MIN_WIDTH = 480;
export const DESKTOP_WIDE_MAIN_MIN_WIDTH = 340;
export const DESKTOP_LEFT_PANEL_MIN_WIDTH = 250;
export const DESKTOP_LEFT_PANEL_DEFAULT_WIDTH = 360;
export const DESKTOP_LEFT_PANEL_MAX_WIDTH = 480;
export const DESKTOP_PRIMARY_NAVIGATION_WIDTH = 60;
export const DESKTOP_RIGHT_PANEL_MIN_WIDTH = 280;
export const DESKTOP_RIGHT_PANEL_DEFAULT_WIDTH = 320;
export const DESKTOP_RIGHT_PANEL_MAX_WIDTH = 480;
export const DESKTOP_RIGHT_PANEL_WIDE_DEFAULT_WIDTH = 480;
export const DESKTOP_RIGHT_PANEL_WIDE_MAX_RATIO = 0.72;
export const PERSISTENT_NAVIGATION_HORIZONTAL_PADDING = 16;
export const PERSISTENT_NAVIGATION_BUTTON_SIZE = 40;
export const PERSISTENT_NAVIGATION_BUTTON_GAP = 4;
export const PERSISTENT_NAVIGATION_HIT_SLOP = 10;
export const PERSISTENT_NAVIGATION_TARGET_GAP = 4;
export const TAURI_HEADER_CONTROL_LEFT = 92;
export const PERSISTENT_NAVIGATION_SIDEBAR_CONTROL_WIDTH = PERSISTENT_NAVIGATION_BUTTON_SIZE;
export const PERSISTENT_NAVIGATION_DESKTOP_CONTROLS_WIDTH = getPersistentNavigationControlsWidth(3);

export type ResponsiveRightPanelMode = 'edge-handle' | 'drawer-toggle' | 'persistent';

/**
 * Keeps right-panel access deterministic at the two layout breakpoints used
 * by the Web workspace. Narrow screens get an out-of-header edge affordance,
 * compact desktop widths reuse the header toggle for a drawer, and wide
 * screens reserve a persistent column.
 */
export function getResponsiveRightPanelMode(windowWidth: number): ResponsiveRightPanelMode {
    if (windowWidth >= DESKTOP_RIGHT_PANEL_MIN_WINDOW_WIDTH) return 'persistent';
    if (windowWidth >= WEB_TABLET_MIN_WIDTH) return 'drawer-toggle';
    return 'edge-handle';
}

export function getPersistentHeaderPointerEvents({
    isWeb,
    inTauri,
}: {
    isWeb: boolean;
    inTauri: boolean;
}): 'none' | 'box-none' {
    return isWeb && !inTauri ? 'none' : 'box-none';
}

export function getDesktopSidebarWidth(windowWidth: number): number {
    if (windowWidth < WEB_TABLET_MIN_WIDTH) return 0;
    return Math.min(Math.max(Math.floor(windowWidth * 0.3), 250), 360);
}

export function supportsDesktopComposerModeSelector({
    isWeb,
    windowWidth,
}: {
    isWeb: boolean;
    windowWidth: number;
}): boolean {
    return isWeb && windowWidth >= WEB_TABLET_MIN_WIDTH;
}

export function getDesktopRightPanelWidth(windowWidth: number): number {
    if (windowWidth < DESKTOP_RIGHT_PANEL_MIN_WINDOW_WIDTH) return 0;
    return Math.min(Math.max(Math.floor(windowWidth * 0.24), 280), 360);
}

export type DesktopPanelSide = 'left' | 'right';

function getDesktopPanelMinimum(side: DesktopPanelSide): number {
    return side === 'left' ? DESKTOP_LEFT_PANEL_MIN_WIDTH : DESKTOP_RIGHT_PANEL_MIN_WIDTH;
}

function getDesktopPanelMaximum(side: DesktopPanelSide, rightMaxWidth?: number): number {
    if (side === 'left') return DESKTOP_LEFT_PANEL_MAX_WIDTH;
    return rightMaxWidth !== undefined ? Math.max(DESKTOP_RIGHT_PANEL_MAX_WIDTH, rightMaxWidth) : DESKTOP_RIGHT_PANEL_MAX_WIDTH;
}

export function getWideDesktopRightPanelMaxWidth(
    workspaceWidth: number,
    mainMinWidth = DESKTOP_MAIN_MIN_WIDTH,
): number {
    const ratioCap = Math.floor(workspaceWidth * DESKTOP_RIGHT_PANEL_WIDE_MAX_RATIO);
    const mainSafeCap = Math.max(DESKTOP_RIGHT_PANEL_MAX_WIDTH, workspaceWidth - mainMinWidth);
    return Math.max(DESKTOP_RIGHT_PANEL_MAX_WIDTH, Math.min(ratioCap, mainSafeCap));
}

export function clampDesktopPanelWidth(side: DesktopPanelSide, width: number, rightMaxWidth?: number): number {
    return Math.round(Math.min(
        Math.max(width, getDesktopPanelMinimum(side)),
        getDesktopPanelMaximum(side, rightMaxWidth),
    ));
}

export function getDesktopWorkspacePanelWidths({
    leftVisible,
    mainMinWidth = DESKTOP_MAIN_MIN_WIDTH,
    requestedLeftWidth,
    requestedRightWidth,
    reservedWidth = 0,
    rightMaxWidth,
    rightVisible,
    windowWidth,
}: {
    leftVisible: boolean;
    mainMinWidth?: number;
    requestedLeftWidth: number;
    requestedRightWidth: number;
    reservedWidth?: number;
    rightMaxWidth?: number;
    rightVisible: boolean;
    windowWidth: number;
}): { left: number; main: number; right: number } {
    const workspaceWidth = Math.max(0, windowWidth - reservedWidth);
    const availableForPanels = Math.max(0, workspaceWidth - mainMinWidth);
    let left = leftVisible ? clampDesktopPanelWidth('left', requestedLeftWidth) : 0;
    let right = rightVisible ? clampDesktopPanelWidth('right', requestedRightWidth, rightMaxWidth) : 0;

    if (left + right > availableForPanels) {
        if (leftVisible && rightVisible) {
            const minimumTotal = DESKTOP_LEFT_PANEL_MIN_WIDTH + DESKTOP_RIGHT_PANEL_MIN_WIDTH;
            if (availableForPanels >= minimumTotal) {
                const leftExtra = Math.max(0, left - DESKTOP_LEFT_PANEL_MIN_WIDTH);
                const rightExtra = Math.max(0, right - DESKTOP_RIGHT_PANEL_MIN_WIDTH);
                const desiredExtra = leftExtra + rightExtra;
                const availableExtra = availableForPanels - minimumTotal;
                const leftShare = desiredExtra > 0 ? leftExtra / desiredExtra : 0.5;
                left = DESKTOP_LEFT_PANEL_MIN_WIDTH + Math.floor(availableExtra * leftShare);
                right = availableForPanels - left;
            } else {
                const leftShare = DESKTOP_LEFT_PANEL_MIN_WIDTH / minimumTotal;
                left = Math.floor(availableForPanels * leftShare);
                right = availableForPanels - left;
            }
        } else if (leftVisible) {
            left = Math.min(left, availableForPanels);
        } else if (rightVisible) {
            right = Math.min(right, availableForPanels);
        }
    }

    return {
        left,
        main: Math.max(mainMinWidth, workspaceWidth - left - right),
        right,
    };
}

export function getDesktopPanelResizeWidth({
    desiredWidth,
    mainMinWidth = DESKTOP_MAIN_MIN_WIDTH,
    oppositePanelVisible,
    oppositePanelWidth,
    rightMaxWidth,
    side,
    windowWidth,
}: {
    desiredWidth: number;
    mainMinWidth?: number;
    oppositePanelVisible: boolean;
    oppositePanelWidth: number;
    rightMaxWidth?: number;
    side: DesktopPanelSide;
    windowWidth: number;
}): number {
    const min = getDesktopPanelMinimum(side);
    const max = getDesktopPanelMaximum(side, rightMaxWidth);
    const availableWidth = Math.max(
        0,
        windowWidth - mainMinWidth - (oppositePanelVisible ? oppositePanelWidth : 0),
    );
    if (availableWidth < min) return Math.round(availableWidth);
    return Math.round(Math.min(Math.max(desiredWidth, min), availableWidth, max));
}

export type DesktopPanelShortcutPresentation = {
    leftAria: string;
    leftLabel: string;
    rightAria: string;
    rightLabel: string;
};

export function getDesktopPanelShortcutPresentation(platform?: string): DesktopPanelShortcutPresentation {
    const detectedPlatform = platform ?? (
        typeof navigator !== 'undefined'
            ? ((navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform
                ?? navigator.platform)
            : ''
    );
    const usesMacModifiers = /Mac|iPhone|iPad|iPod/i.test(detectedPlatform);

    return usesMacModifiers
        ? {
            leftAria: 'Meta+B',
            leftLabel: '⌘B',
            rightAria: 'Alt+Meta+B',
            rightLabel: '⌥⌘B',
        }
        : {
            leftAria: 'Control+B',
            leftLabel: 'Ctrl+B',
            rightAria: 'Alt+Control+B',
            rightLabel: 'Alt+Ctrl+B',
        };
}

const NON_CONVERSATION_SESSION_SEGMENTS = new Set(['search', 'recent']);

export function getDesktopRightPanelSessionIdFromPathname(pathname: string): string | null {
    const cleanPath = pathname.split(/[?#]/, 1)[0] ?? '';
    const match = /^\/session\/([^/]+)\/?$/.exec(cleanPath);
    if (!match) return null;
    const rawId = match[1];
    if (!rawId) return null;
    let decoded = rawId;
    try {
        decoded = decodeURIComponent(rawId);
    } catch {
        decoded = rawId;
    }
    if (!decoded || NON_CONVERSATION_SESSION_SEGMENTS.has(decoded)) return null;
    return decoded;
}

export function isDesktopRightPanelRoute(pathname: string): boolean {
    const cleanPath = pathname.split(/[?#]/, 1)[0] ?? '';
    return cleanPath === '/'
        || cleanPath === '/new'
        || cleanPath === '/projects'
        || getDesktopRightPanelSessionIdFromPathname(cleanPath) !== null;
}

export function isDesktopRightPanelAvailable({
    isTablet,
    supportsPersistentPanel,
    windowWidth,
}: {
    isTablet: boolean;
    supportsPersistentPanel: boolean;
    windowWidth: number;
}): boolean {
    return isTablet
        && supportsPersistentPanel
        && windowWidth >= DESKTOP_RIGHT_PANEL_MIN_WINDOW_WIDTH;
}

export function shouldUseCompactSessionHeader({
    isTablet,
    windowWidth,
}: {
    isTablet: boolean;
    windowWidth: number;
}): boolean {
    return isTablet && windowWidth < DESKTOP_SESSION_HEADER_COMPACT_WINDOW_WIDTH;
}

export type DesktopRightPanelPresentation = 'unavailable' | 'collapsed' | 'expanded';

export function getDesktopRightPanelPresentation({
    available,
    collapsed,
}: {
    available: boolean;
    collapsed: boolean;
}): DesktopRightPanelPresentation {
    if (!available) return 'unavailable';
    return collapsed ? 'collapsed' : 'expanded';
}

export function getPersistentNavigationControlsWidth(buttonCount: number): number {
    if (buttonCount <= 0) return 0;
    return (
        buttonCount * PERSISTENT_NAVIGATION_BUTTON_SIZE
        + (buttonCount - 1) * PERSISTENT_NAVIGATION_BUTTON_GAP
    );
}

export function getPersistentHeaderContentInset({
    windowWidth,
    mainContentWidth,
    headerMaxWidth,
    headerHorizontalPadding,
    sidebarWidth,
    sidebarVisible = true,
    rightPanelWidth = 0,
    controlStartPadding = 0,
    buttonCount,
    controlsWidth,
    targetHitSlop = 0,
}: {
    windowWidth: number;
    /** Measured chat column, including any file-workspace split and outer gaps. */
    mainContentWidth?: number;
    headerMaxWidth: number;
    headerHorizontalPadding: number;
    sidebarWidth?: number;
    sidebarVisible?: boolean;
    /** 主内容右侧被占用的宽度，例如桌面端文件面板。 */
    rightPanelWidth?: number;
    controlStartPadding?: number;
    buttonCount: number;
    /** Exact rendered width when controls are not all square icon buttons. */
    controlsWidth?: number;
    targetHitSlop?: number;
}): number {
    const renderedSidebarWidth = sidebarVisible
        ? sidebarWidth ?? getDesktopSidebarWidth(windowWidth)
        : 0;
    const mainWidth = Math.max(0, mainContentWidth ?? (windowWidth - renderedSidebarWidth - Math.max(0, rightPanelWidth)));
    const renderedHeaderWidth = Math.min(mainWidth, headerMaxWidth);
    const centeredHeaderInset = Math.max(0, (mainWidth - renderedHeaderWidth) / 2);
    const headerTargetHitLeft = centeredHeaderInset + headerHorizontalPadding - targetHitSlop;
    const controlsHitRight = (
        PERSISTENT_NAVIGATION_HORIZONTAL_PADDING
        + controlStartPadding
        + (controlsWidth ?? getPersistentNavigationControlsWidth(buttonCount))
        + PERSISTENT_NAVIGATION_HIT_SLOP
    );

    return Math.max(
        0,
        Math.ceil(controlsHitRight + PERSISTENT_NAVIGATION_TARGET_GAP - headerTargetHitLeft),
    );
}
