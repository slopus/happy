// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

const accountMocks = vi.hoisted(() => ({
    accountKey: 'acct-strip-layout',
    current: true,
}));

vi.mock('@/auth/accountRuntime', () => ({
    getActiveAccountKey: () => accountMocks.accountKey,
    accountRuntimeCurrent: () => accountMocks.current,
    accountStorageId: (base: string) => `${base}:${accountMocks.accountKey}`,
}));

import {
    createInitialSplitTree,
    MAIN_SESSION_PANE_ID,
    MAIN_SESSION_TAB_ID,
    SPLIT_DEFAULT_GAP,
    SPLIT_STRIP_MAX_LEAVES,
    splitPaneWithNewTab,
    type SplitPaneNode,
} from './splitPaneTree';
import {
    buildVisibilityFingerprint,
    clampCustomStripColumnWidth,
    clampStripColumnWidth,
    computeEdgeStepScrollTarget,
    computeScrollTargetForPane,
    computeStripLayout,
    computeStripVisibility,
    DEFAULT_SPLIT_STRIP_PREFERENCES,
    getSplitStripPreferences,
    getStripPaneWidths,
    pruneStripPaneWidths,
    resetSplitStripPreferencesForTest,
    resetStripPaneWidthsForTest,
    setSplitStripPreferences,
    setStripPaneWidth,
    STRIP_APPEND_SLOT_WIDTH,
    STRIP_COLUMN_WIDTH_PRESETS,
    STRIP_DEFAULT_COLUMN_WIDTH,
    STRIP_HARD_MAX_CUSTOM_COLUMN_WIDTH,
    STRIP_MAX_COLUMN_WIDTH,
    STRIP_MINIMAP_GAP,
    STRIP_MINIMAP_HEIGHT,
    STRIP_SCROLLBAR_GUTTER,
    STRIP_WIDENED_TARGET_WIDTH,
    type StripPaneStatus,
} from './splitStripLayout.web';

function buildChainTree(sideCount: number): { root: SplitPaneNode; sidePaneIds: string[] } {
    let seq = 0;
    const createId = (prefix: string) => `${prefix}-${++seq}`;
    let root: SplitPaneNode = createInitialSplitTree(MAIN_SESSION_TAB_ID);
    const sidePaneIds: string[] = [];
    let lastPaneId = MAIN_SESSION_PANE_ID;
    for (let i = 1; i <= sideCount; i += 1) {
        const res = splitPaneWithNewTab(root, lastPaneId, 'horizontal', `sc-${i}`, {
            placement: 'after',
            ratio: 0.5,
            createId,
            maxLeaves: SPLIT_STRIP_MAX_LEAVES,
        });
        root = res.root;
        lastPaneId = res.paneId;
        sidePaneIds.push(res.paneId);
    }
    return { root, sidePaneIds };
}

describe('splitStripLayout.web', () => {
    beforeEach(() => {
        accountMocks.accountKey = 'acct-strip-layout';
        accountMocks.current = true;
        resetSplitStripPreferencesForTest();
        resetStripPaneWidthsForTest();
    });

    it('expands evenly in adaptive sizing when few panes fit, then locks to uniform columnWidth and overflows on more panes', () => {
        const { root: twoPaneRoot } = buildChainTree(1);
        const twoLayout = computeStripLayout(twoPaneRoot, 1520, 900, {
            columnWidth: 420,
            sizing: 'adaptive',
            pinMain: true,
        });
        expect(twoLayout.effectiveBaseWidth).toBe(Math.floor((1520 - SPLIT_DEFAULT_GAP) / 2));
        expect(twoLayout.isOverflowing).toBe(false);
        expect(twoLayout.pinMainActive).toBe(true);
        expect(twoLayout.mainRect?.x).toBe(0);
        expect(twoLayout.sideScrollLeft).toBe((twoLayout.mainRect?.width ?? 0) + SPLIT_DEFAULT_GAP);

        const { root: sixPaneRoot } = buildChainTree(5);
        const sixLayout = computeStripLayout(sixPaneRoot, 1520, 900, {
            columnWidth: 420,
            sizing: 'adaptive',
            pinMain: true,
            showAppendSlot: true,
        });
        expect(sixLayout.effectiveBaseWidth).toBe(420);
        expect(sixLayout.isOverflowing).toBe(true);
        expect(sixLayout.orderedPanes).toHaveLength(6);
        expect(sixLayout.orderedPanes.every(p => p.width === 420)).toBe(true);
        expect(sixLayout.topOffset).toBe(STRIP_MINIMAP_HEIGHT + STRIP_MINIMAP_GAP);
        expect(sixLayout.trackHeight).toBe(900 - STRIP_MINIMAP_HEIGHT - STRIP_MINIMAP_GAP - STRIP_SCROLLBAR_GUTTER);
        expect(sixLayout.appendSlotScrollX).toBe(5 * 420 + 5 * SPLIT_DEFAULT_GAP);
        expect(sixLayout.sideContentWidth).toBe(sixLayout.appendSlotScrollX! + STRIP_APPEND_SLOT_WIDTH);
    });

    it('strictly locks uniform columnWidth in fixed sizing even with 2 panes', () => {
        const { root } = buildChainTree(1);
        const layout = computeStripLayout(root, 1520, 900, {
            columnWidth: 400,
            sizing: 'fixed',
            pinMain: true,
            showAppendSlot: true,
        });
        expect(layout.effectiveBaseWidth).toBe(400);
        expect(layout.mainRect?.width).toBe(400);
        expect(layout.sideRects[0]?.width).toBe(400);
        expect(layout.appendSlotScrollX).toBe(400 + SPLIT_DEFAULT_GAP);
    });

    it('supports unpinned full-track layout, temporary column widening, and full-stage maximize', () => {
        const { root, sidePaneIds } = buildChainTree(5);
        const unpinned = computeStripLayout(root, 1520, 900, {
            columnWidth: 420,
            sizing: 'adaptive',
            pinMain: false,
            widenedPaneIds: new Set([sidePaneIds[2]]),
        });
        expect(unpinned.pinMainActive).toBe(false);
        expect(unpinned.sideScrollLeft).toBe(0);
        expect(unpinned.mainRect?.scrollX).toBe(0);
        const widened = unpinned.sideRects.find(r => r.pane.id === sidePaneIds[2])!;
        expect(widened.isWidened).toBe(true);
        expect(widened.width).toBe(STRIP_WIDENED_TARGET_WIDTH);

        const maxLayout = computeStripLayout(root, 1520, 900, {
            maximizedPaneId: sidePaneIds[1],
        });
        expect(maxLayout.topOffset).toBe(0);
        expect(maxLayout.trackHeight).toBe(900);
        expect(maxLayout.orderedPanes).toHaveLength(1);
        expect(maxLayout.orderedPanes[0].width).toBe(1520);
        expect(maxLayout.orderedPanes[0].isMaximized).toBe(true);
    });

    it('computes visible indices, pinned split range summaries, off-screen attention alerts, and scroll targets', () => {
        const { root, sidePaneIds } = buildChainTree(6);
        const layout = computeStripLayout(root, 1520, 900, {
            columnWidth: 400,
            sizing: 'adaptive',
            pinMain: true,
        });
        const statusByPaneId = new Map<string, StripPaneStatus>([
            [MAIN_SESSION_PANE_ID, 'running'],
            [sidePaneIds[0], 'attention'], // #2
            [sidePaneIds[3], 'attention'], // #5 (off-screen right initially)
        ]);

        const initialVis = computeStripVisibility({ layout, scrollLeft: 0, statusByPaneId });
        expect(initialVis.visiblePaneIds.has(MAIN_SESSION_PANE_ID)).toBe(true);
        expect(initialVis.leftAttentionPaneIds).toEqual([]);
        expect(initialVis.rightAttentionPaneIds).toEqual([sidePaneIds[3]]);
        expect(initialVis.canScrollLeft).toBe(false);
        expect(initialVis.canScrollRight).toBe(true);
        expect(initialVis.range.kind).toBe('contiguous');

        const targetForP5 = computeScrollTargetForPane(layout, sidePaneIds[3], 0, 'start');
        expect(targetForP5).toBeGreaterThan(800);

        const scrolledVis = computeStripVisibility({ layout, scrollLeft: targetForP5!, statusByPaneId });
        expect(scrolledVis.scrolledRight).toBe(true);
        expect(scrolledVis.leftAttentionPaneIds).toEqual([sidePaneIds[0]]);
        expect(scrolledVis.rightAttentionPaneIds).toEqual([]);
        expect(scrolledVis.range).toEqual({
            kind: 'pinned-split',
            restFirst: 5,
            restLast: 7,
            total: 7,
        });
    });

    it('persists and clamps strip preferences safely in localStorage', () => {
        expect(getSplitStripPreferences()).toEqual(DEFAULT_SPLIT_STRIP_PREFERENCES);
        expect(STRIP_MAX_COLUMN_WIDTH).toBe(680);
        expect(STRIP_COLUMN_WIDTH_PRESETS).toEqual([420, 540, 660]);
        expect(clampStripColumnWidth(200)).toBe(340);
        expect(clampStripColumnWidth(999)).toBe(680);
        expect(clampStripColumnWidth(416)).toBe(420);
        expect(clampStripColumnWidth(Number.NaN)).toBe(STRIP_DEFAULT_COLUMN_WIDTH);
        expect(clampCustomStripColumnWidth(200)).toBe(340);
        expect(clampCustomStripColumnWidth(2000)).toBe(STRIP_HARD_MAX_CUSTOM_COLUMN_WIDTH);

        const updated = setSplitStripPreferences({ mode: 'grid', columnWidth: 660, pinMain: false, snap: false });
        expect(updated).toEqual({
            mode: 'grid',
            sizing: 'adaptive',
            columnWidth: 660,
            pinMain: false,
            snap: false,
        });
        expect(getSplitStripPreferences()).toEqual(updated);
    });

    it('overflows 3 columns smoothly at 660px on wide stages and supports independent per-column custom widths', () => {
        const { root: threePaneRoot, sidePaneIds } = buildChainTree(2);

        // At 1800px stage width, 3 columns at 660px exceed viewport width (3*660+20=2000) and scroll immediately.
        const wideThree = computeStripLayout(threePaneRoot, 1800, 900, {
            columnWidth: 660,
            sizing: 'adaptive',
            pinMain: true,
            showAppendSlot: true,
        });
        expect(wideThree.isOverflowing).toBe(true);
        expect(wideThree.mainRect?.width).toBe(660);
        expect(wideThree.sideRects.map(r => r.width)).toEqual([660, 660]);

        // Manually dragging Main wider (820px) and #2 narrower (480px) leaves #3 at uniform 660px.
        const customThree = computeStripLayout(threePaneRoot, 1800, 900, {
            columnWidth: 660,
            sizing: 'adaptive',
            pinMain: true,
            paneWidthOverrides: {
                [MAIN_SESSION_PANE_ID]: 820,
                [sidePaneIds[0]]: 480,
            },
        });
        expect(customThree.mainRect?.width).toBe(820);
        expect(customThree.mainRect?.hasCustomWidth).toBe(true);
        expect(customThree.sideRects[0]?.width).toBe(480);
        expect(customThree.sideRects[0]?.hasCustomWidth).toBe(true);
        expect(customThree.sideRects[1]?.width).toBe(660);
        expect(customThree.sideRects[1]?.hasCustomWidth).toBe(false);

        // On narrow 900px stages, pinned Main guards against crushing the scrollable side track even with 680px columnWidth.
        const narrowGuard = computeStripLayout(threePaneRoot, 900, 700, {
            columnWidth: 680,
            sizing: 'adaptive',
            pinMain: true,
        });
        expect(narrowGuard.mainRect?.width).toBe(540);
        expect(narrowGuard.sideScrollWidth).toBe(900 - 540 - SPLIT_DEFAULT_GAP);

        // Persisting, account-isolating, pruning, and resetting per-column widths in localStorage.
        expect(getStripPaneWidths('root-a')).toEqual({});
        setStripPaneWidth('root-a', MAIN_SESSION_PANE_ID, 815);
        setStripPaneWidth('root-a', sidePaneIds[0], 490);
        expect(getStripPaneWidths('root-a')).toEqual({
            [MAIN_SESSION_PANE_ID]: 815,
            [sidePaneIds[0]]: 490,
        });
        // Switching accounts isolates per-pane widths cleanly.
        accountMocks.accountKey = 'acct-other';
        expect(getStripPaneWidths('root-a')).toEqual({});
        setStripPaneWidth('root-a', MAIN_SESSION_PANE_ID, 600);
        expect(getStripPaneWidths('root-a')).toEqual({ [MAIN_SESSION_PANE_ID]: 600 });
        resetStripPaneWidthsForTest();
        accountMocks.accountKey = 'acct-strip-layout';
        expect(getStripPaneWidths('root-a')).toEqual({
            [MAIN_SESSION_PANE_ID]: 815,
            [sidePaneIds[0]]: 490,
        });
        expect(pruneStripPaneWidths('root-a', new Set([MAIN_SESSION_PANE_ID]))).toEqual({
            [MAIN_SESSION_PANE_ID]: 815,
        });
        expect(setStripPaneWidth('root-a', MAIN_SESSION_PANE_ID, null)).toEqual({});
        expect(getStripPaneWidths('root-a')).toEqual({});

        // P1-3: Dragging side #1 wider in 3-pane adaptive mode must keep Main Chat stationary (zero cursor drift).
        const adaptiveSideDrag = computeStripLayout(threePaneRoot, 1800, 900, {
            columnWidth: 420,
            sizing: 'adaptive',
            pinMain: true,
            paneWidthOverrides: { [sidePaneIds[0]]: 793 },
        });
        const baselineEven = Math.floor((1800 - 2 * SPLIT_DEFAULT_GAP) / 3);
        expect(adaptiveSideDrag.mainRect?.width).toBe(baselineEven);
        expect(adaptiveSideDrag.sideRects[0]?.width).toBe(793);
        expect(adaptiveSideDrag.sideRects[1]?.width).toBe(baselineEven);

        // Narrowing side #1 in 3-pane adaptive mode fills slack via rightmost pane without shifting Main.
        const adaptiveSideNarrow = computeStripLayout(threePaneRoot, 1800, 900, {
            columnWidth: 420,
            sizing: 'adaptive',
            pinMain: true,
            paneWidthOverrides: { [sidePaneIds[0]]: 450 },
        });
        expect(adaptiveSideNarrow.mainRect?.width).toBe(baselineEven);
        expect(adaptiveSideNarrow.sideRects[0]?.width).toBe(450);
        expect(adaptiveSideNarrow.sideRects[1]?.width).toBe(1800 - 2 * SPLIT_DEFAULT_GAP - baselineEven - 450);

        // P1-2: Nearest-scroll target must NEVER overshoot past a column's start when rect.width > sideScrollWidth.
        const tightLaptop = computeStripLayout(threePaneRoot, 1200, 800, {
            columnWidth: 660,
            sizing: 'adaptive',
            pinMain: true,
            showAppendSlot: true,
        });
        expect(tightLaptop.sideScrollWidth).toBe(1200 - 660 - SPLIT_DEFAULT_GAP);
        const side2 = tightLaptop.sideRects[1]!;
        expect(side2.width).toBeGreaterThan(tightLaptop.sideScrollWidth);
        expect(computeScrollTargetForPane(tightLaptop, side2.pane.id, 0, 'nearest')).toBe(side2.scrollX);

        // P2-1: Ultrawide 2-pane adaptive layout keeps paneWidth <= maxResizeWidth (valid ARIA, no snap-back).
        const { root: twoPaneRoot } = buildChainTree(1);
        const ultrawide = computeStripLayout(twoPaneRoot, 2320, 1000, {
            columnWidth: 420,
            sizing: 'adaptive',
            pinMain: true,
        });
        expect(ultrawide.mainRect!.width).toBeLessThanOrEqual(ultrawide.mainRect!.maxResizeWidth);

        // P2-2: Narrow stage with pinned Main dragged to 72% avoids visibility dead zone when gap crosses midpoint.
        const narrowDragged = computeStripLayout(threePaneRoot, 900, 700, {
            columnWidth: 420,
            sizing: 'adaptive',
            pinMain: true,
            paneWidthOverrides: { [MAIN_SESSION_PANE_ID]: 648 },
        });
        const midScroll = narrowDragged.sideRects[0]!.width - Math.floor(narrowDragged.sideScrollWidth / 2);
        const narrowVis = computeStripVisibility({
            layout: narrowDragged,
            scrollLeft: midScroll,
            statusByPaneId: new Map(),
        });
        expect(narrowVis.visibleIndices.length).toBeGreaterThan(1);
    });

    it('never shrinks adaptive 2-pane columns when widening, bounds dual pinned widen, and omits scrollbar gutter without overflow', () => {
        const { root: twoPaneRoot, sidePaneIds } = buildChainTree(1);

        // At 1520px, 2 adaptive panes are already > 720px each, so widening is disabled and never shrinks panes.
        const expectedTwoPaneWidth = Math.floor((1520 - SPLIT_DEFAULT_GAP) / 2);
        const wideViewport = computeStripLayout(twoPaneRoot, 1520, 900, {
            columnWidth: 420,
            sizing: 'adaptive',
            pinMain: true,
            widenedPaneIds: new Set([MAIN_SESSION_PANE_ID, sidePaneIds[0]]),
        });
        expect(wideViewport.isOverflowing).toBe(false);
        expect(wideViewport.scrollbarGutter).toBe(0);
        expect(wideViewport.trackHeight).toBe(900 - STRIP_MINIMAP_HEIGHT - STRIP_MINIMAP_GAP);
        expect(wideViewport.mainRect?.width).toBe(expectedTwoPaneWidth);
        expect(wideViewport.mainRect?.canWiden).toBe(false);
        expect(wideViewport.mainRect?.isWidened).toBe(false);
        expect(wideViewport.sideRects[0]?.width).toBe(expectedTwoPaneWidth);
        expect(wideViewport.sideRects[0]?.canWiden).toBe(false);

        // At 1320px, adaptive 2-pane evenWidth=656 < 720, widening Main expands Main to 720 and keeps Side at 592.
        const mediumViewport = computeStripLayout(twoPaneRoot, 1320, 900, {
            columnWidth: 420,
            sizing: 'adaptive',
            pinMain: true,
            widenedPaneIds: new Set([MAIN_SESSION_PANE_ID]),
        });
        expect(mediumViewport.mainRect?.width).toBe(STRIP_WIDENED_TARGET_WIDTH);
        expect(mediumViewport.mainRect?.isWidened).toBe(true);
        expect(mediumViewport.sideRects[0]?.width).toBe(1320 - SPLIT_DEFAULT_GAP - STRIP_WIDENED_TARGET_WIDTH);

        // Dual pinned Main + Side widen on a 1000px stage bounds Main to 60% (600px) and caps Side against actual Main width.
        const narrowDualWiden = computeStripLayout(twoPaneRoot, 1000, 900, {
            columnWidth: 420,
            sizing: 'adaptive',
            pinMain: true,
            widenedPaneIds: new Set([MAIN_SESSION_PANE_ID, sidePaneIds[0]]),
        });
        expect(narrowDualWiden.mainRect?.width).toBe(600);
        expect(narrowDualWiden.mainRect?.isWidened).toBe(true);
        expect(narrowDualWiden.sideRects[0]?.canWiden).toBe(false);
        expect(narrowDualWiden.sideRects[0]?.width).toBe(420);
    });

    it('partitions off-screen left/right attention without a visibility dead zone and steps cleanly along column edges', () => {
        const { root, sidePaneIds } = buildChainTree(5);
        const layout = computeStripLayout(root, 1400, 900, {
            columnWidth: 400,
            sizing: 'fixed',
            pinMain: true,
        });
        const statusByPaneId = new Map<string, StripPaneStatus>([
            [sidePaneIds[0], 'attention'], // scrollX = 0, right = 400
            [sidePaneIds[4], 'attention'],
        ]);

        // Scroll to 320px: pane #2 has only 80px visible (< 120px threshold), so it must leave visiblePaneIds
        // and immediately enter leftAttentionPaneIds (zero dead-zone gap).
        const vis = computeStripVisibility({ layout, scrollLeft: 320, statusByPaneId });
        expect(vis.visiblePaneIds.has(sidePaneIds[0])).toBe(false);
        expect(vis.leftAttentionPaneIds).toEqual([sidePaneIds[0]]);
        expect(buildVisibilityFingerprint(vis)).toContain(`|${sidePaneIds[0]}|`);

        // Edge chevron stepping lands on exact column scrollX anchors.
        const stepRight = computeEdgeStepScrollTarget(layout, 0, 1);
        expect(stepRight).toBe(layout.sideRects[1].scrollX);
        const stepLeft = computeEdgeStepScrollTarget(layout, stepRight!, -1);
        expect(stepLeft).toBe(0);

        // Snap-aware 'nearest' target aligns cleanly to the off-screen pane's scrollX when scrolling right.
        const nearestRight = computeScrollTargetForPane(layout, sidePaneIds[3], 0, 'nearest');
        expect(nearestRight).toBeGreaterThan(0);
    });
});
