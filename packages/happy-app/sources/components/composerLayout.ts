/**
 * Shared outer layout baseline for `MessageComposer` across Main Chat (`SessionView`),
 * live embedded Side Chat (`SessionView secondaryPane`), and draft Side Chat (`SideChatDraftView`).
 *
 * Kept free of `react-native` imports so both cross-platform `.tsx` components and
 * pure-DOM `.web.tsx` modules share one exact source of truth.
 */

export const COMPOSER_HORIZONTAL_PADDING_REGULAR = 12;
export const COMPOSER_HORIZONTAL_PADDING_COMPACT = 8;
export const COMPOSER_HORIZONTAL_PADDING_BREAKPOINT = 700;

/**
 * Extra bottom inset applied outside `MessageComposer`'s own 8px container padding on Web
 * (`AgentContentView.web.tsx` overlay + `SideChatDraftView` composer shell), giving all
 * desktop chat panes the exact same `safeAreaBottom + 16px` distance from the pane bottom edge.
 */
export const COMPOSER_WEB_OVERLAY_BOTTOM_INSET = 8;

/** Matches `layout.maxWidth` on Web (800px) without pulling in `react-native`. */
export const COMPOSER_DEFAULT_WEB_READING_WIDTH = 800;

export const DESKTOP_COMPOSER_COMPACT_PANE_WIDTH = 420;
export const DESKTOP_COMPOSER_SHORT_PANE_HEIGHT = 760;
export const DESKTOP_COMPOSER_MIN_INPUT_HEIGHT = 48;
export const DESKTOP_COMPOSER_MAX_SHORT_INPUT_HEIGHT = 260;
export const DESKTOP_COMPOSER_INPUT_HEIGHT_RATIO = 0.28;
export const DESKTOP_COMPOSER_MIN_CONTEXT_HEIGHT = 44;
export const DESKTOP_COMPOSER_MAX_SHORT_CONTEXT_HEIGHT = 140;
export const DESKTOP_COMPOSER_CONTEXT_HEIGHT_RATIO = 0.18;

export interface ComposerHorizontalPaddingOptions {
    isWeb: boolean;
    windowWidth: number;
    isMac?: boolean;
    isTablet?: boolean;
}

export function getComposerHorizontalPadding({
    isWeb,
    windowWidth,
    isMac = false,
    isTablet = false,
}: ComposerHorizontalPaddingOptions): number {
    if (isWeb) {
        return windowWidth > COMPOSER_HORIZONTAL_PADDING_BREAKPOINT
            ? COMPOSER_HORIZONTAL_PADDING_REGULAR
            : COMPOSER_HORIZONTAL_PADDING_COMPACT;
    }
    return isMac || isTablet || windowWidth > COMPOSER_HORIZONTAL_PADDING_BREAKPOINT
        ? COMPOSER_HORIZONTAL_PADDING_REGULAR
        : COMPOSER_HORIZONTAL_PADDING_COMPACT;
}

export function getDesktopComposerBottomInset(safeAreaBottom = 0): number {
    const normalizedSafeAreaBottom = Number.isFinite(safeAreaBottom) && safeAreaBottom > 0 ? safeAreaBottom : 0;
    return normalizedSafeAreaBottom + COMPOSER_WEB_OVERLAY_BOTTOM_INSET;
}

export interface SessionReadingWidthOptions {
    fullWidth: boolean;
    paneWidth: number;
    dreamskin: boolean;
    desktopReadingWidth: number;
    defaultMaxWidth?: number;
}

export function resolveSessionReadingWidth({
    fullWidth,
    paneWidth,
    dreamskin,
    desktopReadingWidth,
    defaultMaxWidth = COMPOSER_DEFAULT_WEB_READING_WIDTH,
}: SessionReadingWidthOptions): number {
    if (fullWidth) {
        return paneWidth > 0 ? paneWidth : defaultMaxWidth;
    }
    return dreamskin ? desktopReadingWidth : defaultMaxWidth;
}

export interface DesktopComposerLayoutOptions {
    isWeb: boolean;
    isTablet: boolean;
    isMac?: boolean;
    windowWidth: number;
    paneWidth: number;
    paneHeight: number;
    secondaryPane?: boolean;
    safeAreaBottom?: number;
}

export interface DesktopComposerLayout {
    horizontalPadding: number;
    bottomInset: number;
    maxInputHeight: number | undefined;
    maxContextHeight: number | undefined;
    compact: boolean | undefined;
}

export function getDesktopComposerLayout({
    isWeb,
    isTablet,
    isMac = false,
    windowWidth,
    paneWidth,
    paneHeight,
    secondaryPane = false,
    safeAreaBottom = 0,
}: DesktopComposerLayoutOptions): DesktopComposerLayout {
    const horizontalPadding = getComposerHorizontalPadding({
        isWeb,
        windowWidth,
        isMac,
        isTablet,
    });
    const normalizedSafeAreaBottom = Number.isFinite(safeAreaBottom) && safeAreaBottom > 0 ? safeAreaBottom : 0;
    const bottomInset = isWeb
        ? getDesktopComposerBottomInset(normalizedSafeAreaBottom)
        : normalizedSafeAreaBottom + (isMac ? 8 : 0);

    const isShortWebPane = isWeb && paneHeight > 0 && paneHeight < DESKTOP_COMPOSER_SHORT_PANE_HEIGHT;
    const maxInputHeight = isShortWebPane
        ? Math.max(
            DESKTOP_COMPOSER_MIN_INPUT_HEIGHT,
            Math.min(
                DESKTOP_COMPOSER_MAX_SHORT_INPUT_HEIGHT,
                Math.floor(paneHeight * DESKTOP_COMPOSER_INPUT_HEIGHT_RATIO),
            ),
        )
        : undefined;
    const maxContextHeight = isShortWebPane
        ? Math.max(
            DESKTOP_COMPOSER_MIN_CONTEXT_HEIGHT,
            Math.min(
                DESKTOP_COMPOSER_MAX_SHORT_CONTEXT_HEIGHT,
                Math.floor(paneHeight * DESKTOP_COMPOSER_CONTEXT_HEIGHT_RATIO),
            ),
        )
        : undefined;

    const compact = secondaryPane
        ? (paneWidth > 0 ? paneWidth < DESKTOP_COMPOSER_COMPACT_PANE_WIDTH : true)
        : (isWeb && isTablet && paneWidth > 0 ? paneWidth < DESKTOP_COMPOSER_COMPACT_PANE_WIDTH : undefined);

    return {
        horizontalPadding,
        bottomInset,
        maxInputHeight,
        maxContextHeight,
        compact,
    };
}
