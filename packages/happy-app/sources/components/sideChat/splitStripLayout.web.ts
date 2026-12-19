import {
    listLeaves,
    MAIN_SESSION_TAB_ID,
    SPLIT_DEFAULT_GAP,
    type SplitLeafNode,
    type SplitPaneNode,
} from './splitPaneTree';

export type SplitStageLayoutMode = 'strip' | 'grid';
export type SplitStripSizingMode = 'adaptive' | 'fixed';

export type SplitStripPreferences = {
    mode: SplitStageLayoutMode;
    sizing: SplitStripSizingMode;
    columnWidth: number;
    pinMain: boolean;
    snap: boolean;
};

export type StripPaneStatus = 'running' | 'attention' | 'done' | 'idle';

export type SplitStripPaneRect = {
    pane: SplitLeafNode;
    /** 0-based visual left-to-right column index. */
    orderIndex: number;
    isMain: boolean;
    /** Global stage coordinate (before horizontal scroll offset). */
    x: number;
    /** Coordinate inside the horizontal scroll host (valid for non-main panes and unpinned main). */
    scrollX: number;
    y: number;
    width: number;
    height: number;
    isWidened: boolean;
    canWiden: boolean;
    isMaximized: boolean;
};

export type SplitStripLayoutResult = {
    topOffset: number;
    trackHeight: number;
    scrollbarGutter: number;
    effectiveBaseWidth: number;
    pinMainActive: boolean;
    orderedPanes: SplitStripPaneRect[];
    mainRect: SplitStripPaneRect | null;
    sideRects: SplitStripPaneRect[];
    sideScrollLeft: number;
    sideScrollWidth: number;
    sideContentWidth: number;
    appendSlotScrollX: number | null;
    isOverflowing: boolean;
};

export type StripVisibilitySummary = {
    visiblePaneIds: Set<string>;
    /** 1-based visual column indices currently visible in viewport. */
    visibleIndices: number[];
    leftAttentionPaneIds: string[];
    rightAttentionPaneIds: string[];
    canScrollLeft: boolean;
    canScrollRight: boolean;
    scrolledRight: boolean;
    range:
        | { kind: 'empty'; total: number }
        | { kind: 'contiguous'; first: number; last: number; total: number }
        | { kind: 'pinned-split'; restFirst: number; restLast: number; total: number };
};

export const STRIP_MINIMAP_HEIGHT = 36;
export const STRIP_MINIMAP_GAP = 8;
export const STRIP_SCROLLBAR_GUTTER = 10;
export const STRIP_DEFAULT_COLUMN_WIDTH = 420;
export const STRIP_MIN_COLUMN_WIDTH = 340;
export const STRIP_MAX_COLUMN_WIDTH = 540;
export const STRIP_WIDENED_TARGET_WIDTH = 720;
export const STRIP_APPEND_SLOT_WIDTH = 104;
export const STRIP_COLUMN_WIDTH_PRESETS = [380, 420, 460] as const;

const STORAGE_KEY = 'paws.desktopSplitStagePreferences.v1';

export const DEFAULT_SPLIT_STRIP_PREFERENCES: SplitStripPreferences = {
    mode: 'strip',
    sizing: 'adaptive',
    columnWidth: STRIP_DEFAULT_COLUMN_WIDTH,
    pinMain: true,
    snap: true,
};

export function clampStripColumnWidth(width: number): number {
    if (!Number.isFinite(width)) return STRIP_DEFAULT_COLUMN_WIDTH;
    const rounded = Math.round(width / 10) * 10;
    return Math.max(STRIP_MIN_COLUMN_WIDTH, Math.min(STRIP_MAX_COLUMN_WIDTH, rounded));
}

function normalizePreferences(raw: unknown): SplitStripPreferences {
    if (!raw || typeof raw !== 'object') return { ...DEFAULT_SPLIT_STRIP_PREFERENCES };
    const obj = raw as Record<string, unknown>;
    return {
        mode: obj.mode === 'grid' || obj.mode === 'strip' ? obj.mode : DEFAULT_SPLIT_STRIP_PREFERENCES.mode,
        sizing: obj.sizing === 'fixed' || obj.sizing === 'adaptive' ? obj.sizing : DEFAULT_SPLIT_STRIP_PREFERENCES.sizing,
        columnWidth: typeof obj.columnWidth === 'number'
            ? clampStripColumnWidth(obj.columnWidth)
            : DEFAULT_SPLIT_STRIP_PREFERENCES.columnWidth,
        pinMain: typeof obj.pinMain === 'boolean' ? obj.pinMain : DEFAULT_SPLIT_STRIP_PREFERENCES.pinMain,
        snap: typeof obj.snap === 'boolean' ? obj.snap : DEFAULT_SPLIT_STRIP_PREFERENCES.snap,
    };
}

let cachedPreferences: SplitStripPreferences | null = null;
const preferenceListeners = new Set<() => void>();

function readPreferencesFromStorage(): SplitStripPreferences {
    if (typeof window === 'undefined') return { ...DEFAULT_SPLIT_STRIP_PREFERENCES };
    try {
        const raw = window.localStorage?.getItem(STORAGE_KEY);
        if (!raw) return { ...DEFAULT_SPLIT_STRIP_PREFERENCES };
        return normalizePreferences(JSON.parse(raw));
    } catch {
        return { ...DEFAULT_SPLIT_STRIP_PREFERENCES };
    }
}

export function getSplitStripPreferences(): SplitStripPreferences {
    if (!cachedPreferences) {
        cachedPreferences = readPreferencesFromStorage();
    }
    return cachedPreferences;
}

export function setSplitStripPreferences(
    patch: Partial<SplitStripPreferences> | ((prev: SplitStripPreferences) => SplitStripPreferences),
): SplitStripPreferences {
    const prev = getSplitStripPreferences();
    const next = normalizePreferences(typeof patch === 'function' ? patch(prev) : { ...prev, ...patch });
    if (
        prev.mode === next.mode
        && prev.sizing === next.sizing
        && prev.columnWidth === next.columnWidth
        && prev.pinMain === next.pinMain
        && prev.snap === next.snap
    ) {
        return prev;
    }
    cachedPreferences = next;
    if (typeof window !== 'undefined') {
        try {
            window.localStorage?.setItem(STORAGE_KEY, JSON.stringify(next));
        } catch {
            // Ignore private-browsing / storage quota failures.
        }
    }
    for (const listener of preferenceListeners) {
        listener();
    }
    return next;
}

export function subscribeSplitStripPreferences(listener: () => void): () => void {
    preferenceListeners.add(listener);
    return () => {
        preferenceListeners.delete(listener);
    };
}

export function resetSplitStripPreferencesForTest(initial?: Partial<SplitStripPreferences>): SplitStripPreferences {
    const next = normalizePreferences({ ...DEFAULT_SPLIT_STRIP_PREFERENCES, ...initial });
    cachedPreferences = next;
    if (typeof window !== 'undefined') {
        try {
            if (initial) {
                window.localStorage?.setItem(STORAGE_KEY, JSON.stringify(next));
            } else {
                window.localStorage?.removeItem(STORAGE_KEY);
            }
        } catch {
            // Ignore storage errors in tests.
        }
    }
    for (const listener of preferenceListeners) {
        listener();
    }
    return next;
}

/**
 * Computes the horizontal strip layout for all leaves in `root`:
 * - Maximized pane fills the full stage without reserving the top minimap bar.
 * - Adaptive sizing expands evenly when few panes fit comfortably inside `stageWidth`,
 *   then locks to `columnWidth` and enters smooth horizontal overflow once additional panes open.
 * - Pinned Main keeps Main stationary on the left (`x = 0`) and starts the scrollable side track
 *   cleanly at `mainWidth + gap` with zero overlap or transparency bleed-through.
 */
export function computeStripLayout(
    root: SplitPaneNode,
    stageWidth: number,
    stageHeight: number,
    options?: {
        gap?: number;
        columnWidth?: number;
        sizing?: SplitStripSizingMode;
        pinMain?: boolean;
        widenedPaneIds?: ReadonlySet<string>;
        maximizedPaneId?: string | null;
        mainTabId?: string;
        showAppendSlot?: boolean;
        showMinimap?: boolean;
    },
): SplitStripLayoutResult {
    const gap = options?.gap ?? SPLIT_DEFAULT_GAP;
    const baseColWidth = clampStripColumnWidth(options?.columnWidth ?? STRIP_DEFAULT_COLUMN_WIDTH);
    const sizing: SplitStripSizingMode = options?.sizing ?? 'adaptive';
    const mainTabId = options?.mainTabId ?? MAIN_SESSION_TAB_ID;
    const widenedPaneIds = options?.widenedPaneIds;
    const safeWidth = Math.max(0, Math.round(stageWidth));
    const safeHeight = Math.max(0, Math.round(stageHeight));

    const rawLeaves = listLeaves(root);
    const mainLeaf = rawLeaves.find(leaf => leaf.tabIds.includes(mainTabId)) ?? null;
    const maximizedLeaf = options?.maximizedPaneId
        ? rawLeaves.find(leaf => leaf.id === options.maximizedPaneId) ?? null
        : null;

    if (maximizedLeaf) {
        const isMain = maximizedLeaf.tabIds.includes(mainTabId);
        const rect: SplitStripPaneRect = {
            pane: maximizedLeaf,
            orderIndex: 0,
            isMain,
            x: 0,
            scrollX: 0,
            y: 0,
            width: safeWidth,
            height: safeHeight,
            isWidened: false,
            canWiden: false,
            isMaximized: true,
        };
        return {
            topOffset: 0,
            trackHeight: safeHeight,
            scrollbarGutter: 0,
            effectiveBaseWidth: safeWidth,
            pinMainActive: false,
            orderedPanes: [rect],
            mainRect: isMain ? rect : null,
            sideRects: isMain ? [] : [rect],
            sideScrollLeft: 0,
            sideScrollWidth: safeWidth,
            sideContentWidth: safeWidth,
            appendSlotScrollX: null,
            isOverflowing: false,
        };
    }

    const pinMainActive = Boolean(
        (options?.pinMain ?? true)
        && mainLeaf
        && mainLeaf.activeTabId === mainTabId
        && rawLeaves.length > 1,
    );
    const orderedLeaves = pinMainActive && mainLeaf
        ? [mainLeaf, ...rawLeaves.filter(leaf => leaf.id !== mainLeaf.id)]
        : rawLeaves;

    const showMinimap = (options?.showMinimap ?? true) && orderedLeaves.length > 1;
    const topOffset = showMinimap ? STRIP_MINIMAP_HEIGHT + STRIP_MINIMAP_GAP : 0;

    const paneCount = orderedLeaves.length;
    const activeWidenedIds = new Set<string>();
    if (widenedPaneIds && paneCount > 1) {
        for (const leaf of orderedLeaves) {
            if (widenedPaneIds.has(leaf.id)) activeWidenedIds.add(leaf.id);
        }
    }
    const widenedCount = activeWidenedIds.size;

    let effectiveBaseWidth = baseColWidth;
    if (paneCount === 1) {
        effectiveBaseWidth = safeWidth;
    } else if (sizing === 'adaptive' && safeWidth > 0) {
        const evenWidth = Math.floor((safeWidth - gap * (paneCount - 1)) / paneCount);
        if (widenedCount === 0 || evenWidth >= STRIP_WIDENED_TARGET_WIDTH) {
            effectiveBaseWidth = Math.max(baseColWidth, evenWidth);
        } else {
            // Keep remaining non-widened panes filling available space without shrinking below baseColWidth.
            const nonWidenedCount = paneCount - widenedCount;
            if (nonWidenedCount > 0) {
                const remaining = safeWidth - gap * (paneCount - 1) - widenedCount * STRIP_WIDENED_TARGET_WIDTH;
                effectiveBaseWidth = Math.max(baseColWidth, Math.floor(remaining / nonWidenedCount));
            } else {
                effectiveBaseWidth = baseColWidth;
            }
        }
    }

    // Clamp single-pane width on narrow desktop windows so one pane never exceeds stage width.
    if (safeWidth > 0) {
        effectiveBaseWidth = Math.min(effectiveBaseWidth, Math.max(260, safeWidth));
    }

    const computePaneMaxWide = (isMain: boolean, pinnedMainWidth?: number): number => {
        if (paneCount <= 1) return effectiveBaseWidth;
        if (isMain && pinMainActive) {
            return Math.round(Math.max(effectiveBaseWidth, Math.min(STRIP_WIDENED_TARGET_WIDTH, Math.floor(safeWidth * 0.6))));
        }
        const availForSide = pinMainActive
            ? Math.max(effectiveBaseWidth, safeWidth - (pinnedMainWidth ?? effectiveBaseWidth) - gap - 20)
            : Math.max(effectiveBaseWidth, safeWidth - 24);
        return Math.round(Math.max(effectiveBaseWidth, Math.min(STRIP_WIDENED_TARGET_WIDTH, availForSide)));
    };

    const resolvePaneSize = (
        leaf: SplitLeafNode,
        isMain: boolean,
        pinnedMainWidth?: number,
    ): { width: number; isWidened: boolean; canWiden: boolean } => {
        const maxWide = computePaneMaxWide(isMain, pinnedMainWidth);
        const canWiden = maxWide > effectiveBaseWidth + 8;
        const requestedWide = activeWidenedIds.has(leaf.id);
        if (!requestedWide || !canWiden) {
            return { width: effectiveBaseWidth, isWidened: false, canWiden };
        }
        return { width: maxWide, isWidened: true, canWiden: true };
    };

    const orderedPanes: SplitStripPaneRect[] = [];
    const sideRects: SplitStripPaneRect[] = [];
    let mainRect: SplitStripPaneRect | null = null;
    let sideScrollLeft = 0;
    let sideScrollWidth = safeWidth;
    let sideCursor = 0;
    let appendSlotScrollX: number | null = null;

    if (pinMainActive && mainLeaf) {
        const mainSized = resolvePaneSize(mainLeaf, true);
        mainRect = {
            pane: mainLeaf,
            orderIndex: 0,
            isMain: true,
            x: 0,
            scrollX: 0,
            y: topOffset,
            width: mainSized.width,
            height: 0,
            isWidened: mainSized.isWidened,
            canWiden: mainSized.canWiden,
            isMaximized: false,
        };
        orderedPanes.push(mainRect);
        sideScrollLeft = Math.min(safeWidth, mainSized.width + gap);
        sideScrollWidth = Math.max(0, safeWidth - sideScrollLeft);

        let orderIndex = 1;
        for (const leaf of orderedLeaves) {
            if (leaf.id === mainLeaf.id) continue;
            const sized = resolvePaneSize(leaf, false, mainSized.width);
            const rect: SplitStripPaneRect = {
                pane: leaf,
                orderIndex,
                isMain: false,
                x: sideScrollLeft + sideCursor,
                scrollX: sideCursor,
                y: topOffset,
                width: sized.width,
                height: 0,
                isWidened: sized.isWidened,
                canWiden: sized.canWiden,
                isMaximized: false,
            };
            orderedPanes.push(rect);
            sideRects.push(rect);
            sideCursor += sized.width + gap;
            orderIndex += 1;
        }
    } else {
        sideScrollLeft = 0;
        sideScrollWidth = safeWidth;
        orderedLeaves.forEach((leaf, orderIndex) => {
            const isMain = leaf.tabIds.includes(mainTabId);
            const sized = resolvePaneSize(leaf, isMain);
            const rect: SplitStripPaneRect = {
                pane: leaf,
                orderIndex,
                isMain,
                x: sideCursor,
                scrollX: sideCursor,
                y: topOffset,
                width: sized.width,
                height: 0,
                isWidened: sized.isWidened,
                canWiden: sized.canWiden,
                isMaximized: false,
            };
            orderedPanes.push(rect);
            if (isMain) mainRect = rect;
            else sideRects.push(rect);
            sideCursor += sized.width + gap;
        });
    }

    let sideContentWidth = Math.max(0, sideCursor > 0 ? sideCursor - gap : 0);
    const shouldShowAppend = Boolean(
        options?.showAppendSlot
        && paneCount > 1
        && (sizing === 'fixed' || sideContentWidth > sideScrollWidth + 2),
    );
    if (shouldShowAppend) {
        appendSlotScrollX = sideContentWidth > 0 ? sideContentWidth + gap : 0;
        sideContentWidth = appendSlotScrollX + STRIP_APPEND_SLOT_WIDTH;
    }

    const isOverflowing = sideContentWidth > sideScrollWidth + 2;
    const scrollbarGutter = isOverflowing ? STRIP_SCROLLBAR_GUTTER : 0;
    const trackHeight = Math.max(0, safeHeight - topOffset - scrollbarGutter);
    for (const rect of orderedPanes) {
        rect.height = trackHeight;
    }

    return {
        topOffset,
        trackHeight,
        scrollbarGutter,
        effectiveBaseWidth,
        pinMainActive,
        orderedPanes,
        mainRect,
        sideRects,
        sideScrollLeft,
        sideScrollWidth,
        sideContentWidth: Math.max(sideContentWidth, sideScrollWidth),
        appendSlotScrollX,
        isOverflowing,
    };
}

/**
 * Computes which strip columns are visible at `scrollLeft`, plus off-screen attention counts
 * and a structured range summary (`#1–#4 / 7` or `主 + #5–#7 / 7`).
 */
export function computeStripVisibility(params: {
    layout: SplitStripLayoutResult;
    scrollLeft: number;
    statusByPaneId: ReadonlyMap<string, StripPaneStatus>;
}): StripVisibilitySummary {
    const { layout, statusByPaneId } = params;
    const maxScroll = Math.max(0, layout.sideContentWidth - layout.sideScrollWidth);
    const scrollLeft = Math.max(0, Math.min(maxScroll, params.scrollLeft));

    const visiblePaneIds = new Set<string>();
    const visibleIndices: number[] = [];
    const leftAttentionPaneIds: string[] = [];
    const rightAttentionPaneIds: string[] = [];

    const viewStart = scrollLeft;
    const viewEnd = scrollLeft + layout.sideScrollWidth;

    for (const rect of layout.orderedPanes) {
        const status = statusByPaneId.get(rect.pane.id) ?? 'idle';
        if (rect.isMain && layout.pinMainActive) {
            visiblePaneIds.add(rect.pane.id);
            visibleIndices.push(rect.orderIndex + 1);
            continue;
        }
        const left = rect.scrollX;
        const right = rect.scrollX + rect.width;
        const overlap = Math.min(right, viewEnd) - Math.max(left, viewStart);
        const visibleThreshold = Math.min(rect.width * 0.42, 120);
        if (overlap > visibleThreshold) {
            visiblePaneIds.add(rect.pane.id);
            visibleIndices.push(rect.orderIndex + 1);
        } else if (status === 'attention') {
            if (right <= viewStart + visibleThreshold) {
                leftAttentionPaneIds.push(rect.pane.id);
            } else {
                rightAttentionPaneIds.push(rect.pane.id);
            }
        }
    }

    const total = layout.orderedPanes.length;
    let range: StripVisibilitySummary['range'] = { kind: 'empty', total };
    if (visibleIndices.length > 0) {
        if (
            layout.pinMainActive
            && visibleIndices[0] === 1
            && visibleIndices.length > 1
            && visibleIndices[1] > 2
        ) {
            range = {
                kind: 'pinned-split',
                restFirst: visibleIndices[1],
                restLast: visibleIndices[visibleIndices.length - 1],
                total,
            };
        } else {
            range = {
                kind: 'contiguous',
                first: visibleIndices[0],
                last: visibleIndices[visibleIndices.length - 1],
                total,
            };
        }
    }

    return {
        visiblePaneIds,
        visibleIndices,
        leftAttentionPaneIds,
        rightAttentionPaneIds,
        canScrollLeft: layout.isOverflowing && scrollLeft > 10,
        canScrollRight: layout.isOverflowing && scrollLeft < maxScroll - 10,
        scrolledRight: scrollLeft > 4,
        range,
    };
}

/**
 * Computes the horizontal `scrollLeft` target that brings `paneId` cleanly into view.
 */
export function computeScrollTargetForPane(
    layout: SplitStripLayoutResult,
    paneId: string,
    currentScrollLeft: number,
    align: 'start' | 'nearest' = 'start',
): number | null {
    const rect = layout.orderedPanes.find(item => item.pane.id === paneId);
    if (!rect) return null;
    if (rect.isMain && layout.pinMainActive) return null;
    const maxScroll = Math.max(0, layout.sideContentWidth - layout.sideScrollWidth);
    if (maxScroll <= 0) return 0;

    if (align === 'nearest') {
        const viewStart = currentScrollLeft;
        const viewEnd = currentScrollLeft + layout.sideScrollWidth;
        if (rect.scrollX >= viewStart && rect.scrollX + rect.width <= viewEnd) {
            return currentScrollLeft;
        }
        if (rect.scrollX + rect.width > viewEnd) {
            // Snap to the earliest column start that keeps the target pane fully visible so
            // `scroll-snap-type: x proximity` never pulls a newly revealed pane backward.
            const minRequired = rect.scrollX + rect.width - layout.sideScrollWidth;
            const scrollable = layout.orderedPanes.filter(item => !(item.isMain && layout.pinMainActive));
            const snapCandidate = scrollable.find(item => item.scrollX >= minRequired && item.scrollX <= rect.scrollX);
            const target = snapCandidate ? snapCandidate.scrollX : minRequired;
            return Math.max(0, Math.min(maxScroll, target));
        }
    }
    return Math.max(0, Math.min(maxScroll, rect.scrollX));
}

/**
 * Computes the next/previous column-aligned scroll target for edge chevron clicks,
 * accurately stepping across widened columns (720px) without getting stuck on snap boundaries.
 */
export function computeEdgeStepScrollTarget(
    layout: SplitStripLayoutResult,
    currentScrollLeft: number,
    direction: -1 | 1,
): number {
    const maxScroll = Math.max(0, layout.sideContentWidth - layout.sideScrollWidth);
    if (maxScroll <= 0) return 0;
    const stops = layout.orderedPanes
        .filter(item => !(item.isMain && layout.pinMainActive))
        .map(item => Math.max(0, Math.min(maxScroll, item.scrollX)));
    if (stops.length === 0) return 0;
    if (direction > 0) {
        const nextStop = stops.find(stop => stop > currentScrollLeft + 16);
        return nextStop ?? maxScroll;
    }
    for (let i = stops.length - 1; i >= 0; i -= 1) {
        if (stops[i] < currentScrollLeft - 16) {
            return stops[i];
        }
    }
    return 0;
}

/**
 * Stable string fingerprint for visibility-driven UI state so horizontal scroll handlers only
 * trigger React re-renders when visible columns, attention counts, or scroll-edge flags actually change.
 */
export function buildVisibilityFingerprint(vis: StripVisibilitySummary): string {
    return [
        vis.visibleIndices.join(','),
        vis.leftAttentionPaneIds.join(','),
        vis.rightAttentionPaneIds.join(','),
        vis.canScrollLeft ? '1' : '0',
        vis.canScrollRight ? '1' : '0',
        vis.scrolledRight ? '1' : '0',
    ].join('|');
}
