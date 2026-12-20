import { describe, expect, it } from 'vitest';
import {
    COMPOSER_DEFAULT_WEB_READING_WIDTH,
    COMPOSER_HORIZONTAL_PADDING_COMPACT,
    COMPOSER_HORIZONTAL_PADDING_REGULAR,
    COMPOSER_WEB_OVERLAY_BOTTOM_INSET,
    getComposerHorizontalPadding,
    getDesktopComposerBottomInset,
    getDesktopComposerLayout,
    resolveSessionReadingWidth,
} from './composerLayout';

describe('composerLayout', () => {
    it('computes identical horizontal padding across Web and native breakpoints', () => {
        expect(getComposerHorizontalPadding({ isWeb: true, windowWidth: 1280 })).toBe(COMPOSER_HORIZONTAL_PADDING_REGULAR);
        expect(getComposerHorizontalPadding({ isWeb: true, windowWidth: 701 })).toBe(COMPOSER_HORIZONTAL_PADDING_REGULAR);
        expect(getComposerHorizontalPadding({ isWeb: true, windowWidth: 700 })).toBe(COMPOSER_HORIZONTAL_PADDING_COMPACT);
        expect(getComposerHorizontalPadding({ isWeb: true, windowWidth: 390 })).toBe(COMPOSER_HORIZONTAL_PADDING_COMPACT);

        expect(getComposerHorizontalPadding({ isWeb: false, windowWidth: 390, isTablet: false, isMac: false })).toBe(COMPOSER_HORIZONTAL_PADDING_COMPACT);
        expect(getComposerHorizontalPadding({ isWeb: false, windowWidth: 390, isTablet: true, isMac: false })).toBe(COMPOSER_HORIZONTAL_PADDING_REGULAR);
        expect(getComposerHorizontalPadding({ isWeb: false, windowWidth: 390, isTablet: false, isMac: true })).toBe(COMPOSER_HORIZONTAL_PADDING_REGULAR);
        expect(getComposerHorizontalPadding({ isWeb: false, windowWidth: 844, isTablet: false, isMac: false })).toBe(COMPOSER_HORIZONTAL_PADDING_REGULAR);
    });

    it('adds the shared Web overlay bottom inset on top of safe-area bottom', () => {
        expect(getDesktopComposerBottomInset()).toBe(COMPOSER_WEB_OVERLAY_BOTTOM_INSET);
        expect(getDesktopComposerBottomInset(0)).toBe(8);
        expect(getDesktopComposerBottomInset(20)).toBe(28);
        expect(getDesktopComposerBottomInset(-5)).toBe(8);
        expect(getDesktopComposerBottomInset(Number.NaN)).toBe(8);
    });

    it('resolves reading width consistently across single-column and split-pane sessions', () => {
        expect(resolveSessionReadingWidth({
            fullWidth: false,
            paneWidth: 1100,
            dreamskin: false,
            desktopReadingWidth: 960,
        })).toBe(COMPOSER_DEFAULT_WEB_READING_WIDTH);

        expect(resolveSessionReadingWidth({
            fullWidth: false,
            paneWidth: 1100,
            dreamskin: true,
            desktopReadingWidth: 1040,
        })).toBe(1040);

        expect(resolveSessionReadingWidth({
            fullWidth: true,
            paneWidth: 920,
            dreamskin: false,
            desktopReadingWidth: 960,
        })).toBe(920);

        expect(resolveSessionReadingWidth({
            fullWidth: true,
            paneWidth: 0,
            dreamskin: true,
            desktopReadingWidth: 960,
        })).toBe(COMPOSER_DEFAULT_WEB_READING_WIDTH);
    });

    it('aligns Main Chat and Side Chat horizontalPadding, bottomInset, and maxInputHeight while preserving narrow compact mode', () => {
        // Regular desktop split panes (>= 420 wide, >= 760 tall) produce identical layout baselines.
        const mainTall = getDesktopComposerLayout({
            isWeb: true,
            isTablet: true,
            windowWidth: 1440,
            paneWidth: 560,
            paneHeight: 840,
            secondaryPane: false,
            safeAreaBottom: 0,
        });
        const sideTall = getDesktopComposerLayout({
            isWeb: true,
            isTablet: true,
            windowWidth: 1440,
            paneWidth: 520,
            paneHeight: 840,
            secondaryPane: true,
            safeAreaBottom: 0,
        });
        expect(mainTall).toEqual({
            horizontalPadding: 12,
            bottomInset: 8,
            maxInputHeight: undefined,
            maxContextHeight: undefined,
            compact: false,
        });
        expect(sideTall).toEqual(mainTall);

        // Short vertical split panes (< 760 tall) share the exact same maxInputHeight & maxContextHeight formula.
        const mainShort = getDesktopComposerLayout({
            isWeb: true,
            isTablet: true,
            windowWidth: 1440,
            paneWidth: 560,
            paneHeight: 400,
            secondaryPane: false,
            safeAreaBottom: 10,
        });
        const sideShort = getDesktopComposerLayout({
            isWeb: true,
            isTablet: true,
            windowWidth: 1440,
            paneWidth: 560,
            paneHeight: 400,
            secondaryPane: true,
            safeAreaBottom: 10,
        });
        expect(mainShort).toEqual({
            horizontalPadding: 12,
            bottomInset: 18,
            maxInputHeight: 112,
            maxContextHeight: 72,
            compact: false,
        });
        expect(sideShort).toEqual(mainShort);

        // Very short pane clamps to floor values (48 / 44).
        const tinyPane = getDesktopComposerLayout({
            isWeb: true,
            isTablet: true,
            windowWidth: 1440,
            paneWidth: 360,
            paneHeight: 120,
            secondaryPane: true,
        });
        expect(tinyPane).toEqual({
            horizontalPadding: 12,
            bottomInset: 8,
            maxInputHeight: 48,
            maxContextHeight: 44,
            compact: true,
        });

        // Narrow side pane (< 420) keeps compact=true while unmeasured side pane defaults safely to compact=true.
        expect(getDesktopComposerLayout({
            isWeb: true,
            isTablet: true,
            windowWidth: 1440,
            paneWidth: 380,
            paneHeight: 840,
            secondaryPane: true,
        }).compact).toBe(true);
        expect(getDesktopComposerLayout({
            isWeb: true,
            isTablet: true,
            windowWidth: 1440,
            paneWidth: 0,
            paneHeight: 0,
            secondaryPane: true,
        }).compact).toBe(true);
        expect(getDesktopComposerLayout({
            isWeb: true,
            isTablet: true,
            windowWidth: 1440,
            paneWidth: 0,
            paneHeight: 0,
            secondaryPane: false,
        }).compact).toBeUndefined();
    });
});
