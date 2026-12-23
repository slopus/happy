import * as accountRuntime from '@/auth/accountRuntime';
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
    hasCustomWidth: boolean;
    canWiden: boolean;
    minResizeWidth: number;
    maxResizeWidth: number;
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
export const STRIP_MAX_COLUMN_WIDTH = 680;
export const STRIP_MAX_CUSTOM_COLUMN_WIDTH = 960;
export const STRIP_HARD_MAX_CUSTOM_COLUMN_WIDTH = 1600;
export const STRIP_WIDENED_TARGET_WIDTH = 720;
export const STRIP_APPEND_SLOT_WIDTH = 104;
export const STRIP_COLUMN_WIDTH_PRESETS = [420, 540, 660] as const;

const STORAGE_KEY = 'paws.desktopSplitStagePreferences.v1';
const STORAGE_PANE_WIDTHS_KEY_BASE = 'paws.desktopSplitStripPaneWidths.v1';
const MAX_PERSISTED_PANE_WIDTH_WORKSPACES = 40;
const FORBIDDEN_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const EMPTY_PANE_WIDTHS: Readonly<Record<string, number>> = Object.freeze({});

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

export function clampCustomStripColumnWidth(width: number): number {
    if (!Number.isFinite(width)) return STRIP_DEFAULT_COLUMN_WIDTH;
    return Math.max(STRIP_MIN_COLUMN_WIDTH, Math.min(STRIP_HARD_MAX_CUSTOM_COLUMN_WIDTH, Math.round(width)));
}

export function resolveStripPaneResizeBounds(params: {
    isMain: boolean;
    pinMainActive: boolean;
    stageWidth: number;
    minUpperBound?: number;
}): { minWidth: number; maxWidth: number } {
    const safeWidth = Math.max(0, Math.round(params.stageWidth));
    const minWidth = safeWidth > 0
        ? Math.min(STRIP_MIN_COLUMN_WIDTH, Math.max(260, safeWidth))
        : STRIP_MIN_COLUMN_WIDTH;
    const ceiling = Math.min(
        STRIP_HARD_MAX_CUSTOM_COLUMN_WIDTH,
        Math.max(STRIP_MAX_CUSTOM_COLUMN_WIDTH, Math.round(params.minUpperBound ?? 0)),
    );
    if (safeWidth <= 0) {
        return { minWidth, maxWidth: ceiling };
    }
    const maxCap = params.isMain && params.pinMainActive
        ? Math.floor(safeWidth * 0.72)
        : safeWidth - 24;
    const maxWidth = Math.max(minWidth, Math.min(ceiling, maxCap));
    return { minWidth, maxWidth };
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

type PersistedPaneWidthMap = Record<string, Record<string, number>>;

let cachedPaneWidthsStorageKey: string | null = null;
let cachedPaneWidthsByRoot: PersistedPaneWidthMap = {};
const cachedWorkspaceSnapshots = new Map<string, Readonly<Record<string, number>>>();
const paneWidthListeners = new Set<() => void>();

function isAccountRuntimeCurrent(): boolean {
    try {
        const fn = (accountRuntime as Record<string, unknown>).accountRuntimeCurrent;
        if (typeof fn === 'function') return Boolean((fn as () => boolean)());
    } catch {
        // Partial test mocks may omit accountRuntimeCurrent.
    }
    return true;
}

function resolvePaneWidthsStorageKey(allowFrozen = false): string | null {
    if (!allowFrozen && !isAccountRuntimeCurrent()) return null;
    try {
        const fn = (accountRuntime as Record<string, unknown>).accountStorageId;
        if (typeof fn === 'function') {
            const scoped = (fn as (base: string) => string)(STORAGE_PANE_WIDTHS_KEY_BASE);
            if (typeof scoped === 'string' && scoped.length > 0) return scoped;
        }
    } catch {
        // Partial test mocks may omit accountStorageId.
    }
    try {
        const fn = (accountRuntime as Record<string, unknown>).getActiveAccountKey;
        if (typeof fn === 'function') {
            const key = (fn as () => string | null)();
            if (typeof key === 'string' && key.length > 0) return `${STORAGE_PANE_WIDTHS_KEY_BASE}:${key}`;
        }
    } catch {
        // Partial test mocks may omit getActiveAccountKey.
    }
    return `${STORAGE_PANE_WIDTHS_KEY_BASE}:default`;
}

function isSafeRecordKey(key: string): boolean {
    return key.length > 0 && !FORBIDDEN_OBJECT_KEYS.has(key);
}

function normalizeWorkspacePaneWidths(raw: unknown): Record<string, number> {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    const next: Record<string, number> = Object.create(null);
    for (const [paneId, value] of Object.entries(raw as Record<string, unknown>)) {
        if (!isSafeRecordKey(paneId) || typeof value !== 'number' || !Number.isFinite(value)) continue;
        next[paneId] = clampCustomStripColumnWidth(value);
    }
    return { ...next };
}

function readAllStripPaneWidthsForKey(storageKey: string): PersistedPaneWidthMap {
    if (typeof window === 'undefined') return {};
    try {
        const raw = window.localStorage?.getItem(storageKey);
        if (!raw) return {};
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
        const result: PersistedPaneWidthMap = {};
        for (const [rootId, entry] of Object.entries(parsed as Record<string, unknown>)) {
            if (!isSafeRecordKey(rootId)) continue;
            const normalized = normalizeWorkspacePaneWidths(entry);
            if (Object.keys(normalized).length > 0) {
                result[rootId] = normalized;
            }
        }
        return result;
    } catch {
        return {};
    }
}

function ensurePaneWidthsCacheLoaded(allowFrozen = false): string | null {
    const storageKey = resolvePaneWidthsStorageKey(allowFrozen);
    if (!storageKey) return null;
    if (cachedPaneWidthsStorageKey !== storageKey) {
        cachedPaneWidthsStorageKey = storageKey;
        cachedPaneWidthsByRoot = readAllStripPaneWidthsForKey(storageKey);
        cachedWorkspaceSnapshots.clear();
    }
    return storageKey;
}

function writeAllStripPaneWidths(storageKey: string, map: PersistedPaneWidthMap): void {
    if (typeof window === 'undefined') return;
    if (!isAccountRuntimeCurrent()) return;
    try {
        const entries = Object.entries(map).filter(([rootId, widths]) => isSafeRecordKey(rootId) && Object.keys(widths).length > 0);
        if (entries.length === 0) {
            window.localStorage?.removeItem(storageKey);
            return;
        }
        const bounded = Object.fromEntries(entries.slice(-MAX_PERSISTED_PANE_WIDTH_WORKSPACES));
        window.localStorage?.setItem(storageKey, JSON.stringify(bounded));
    } catch {
        // Ignore storage errors in private browsing / quota failures.
    }
}

function notifyPaneWidthListeners(): void {
    for (const listener of paneWidthListeners) {
        listener();
    }
}

export function subscribeStripPaneWidths(listener: () => void): () => void {
    paneWidthListeners.add(listener);
    return () => {
        paneWidthListeners.delete(listener);
    };
}

export function getStripPaneWidthsSnapshot(parentRootId: string): Readonly<Record<string, number>> {
    if (!isSafeRecordKey(parentRootId)) return EMPTY_PANE_WIDTHS;
    const storageKey = ensurePaneWidthsCacheLoaded(true);
    if (!storageKey) return EMPTY_PANE_WIDTHS;
    const entry = cachedPaneWidthsByRoot[parentRootId];
    if (!entry || Object.keys(entry).length === 0) return EMPTY_PANE_WIDTHS;
    const cached = cachedWorkspaceSnapshots.get(parentRootId);
    if (cached) return cached;
    const frozen = Object.freeze({ ...entry });
    cachedWorkspaceSnapshots.set(parentRootId, frozen);
    return frozen;
}

export function getStripPaneWidths(parentRootId: string): Record<string, number> {
    const snapshot = getStripPaneWidthsSnapshot(parentRootId);
    return snapshot === EMPTY_PANE_WIDTHS ? {} : { ...snapshot };
}

export function setStripPaneWidth(
    parentRootId: string,
    paneId: string,
    width: number | null,
    persist = true,
): Record<string, number> {
    if (!isSafeRecordKey(parentRootId) || !isSafeRecordKey(paneId)) return {};
    const storageKey = ensurePaneWidthsCacheLoaded(false);
    if (!storageKey) return {};
    const existing = cachedPaneWidthsByRoot[parentRootId] ?? {};
    const nextValue = width === null || !Number.isFinite(width)
        ? null
        : clampCustomStripColumnWidth(width);
    if (nextValue === null && !(paneId in existing)) {
        return { ...existing };
    }
    if (nextValue !== null && existing[paneId] === nextValue && !persist) {
        return { ...existing };
    }
    const nextWs: Record<string, number> = { ...existing };
    if (nextValue === null) {
        delete nextWs[paneId];
    } else {
        nextWs[paneId] = nextValue;
    }
    // Move touched workspace to the end so recent workspaces survive bounded eviction.
    delete cachedPaneWidthsByRoot[parentRootId];
    if (Object.keys(nextWs).length > 0) {
        cachedPaneWidthsByRoot[parentRootId] = nextWs;
    }
    cachedWorkspaceSnapshots.delete(parentRootId);
    if (persist) {
        writeAllStripPaneWidths(storageKey, cachedPaneWidthsByRoot);
    }
    notifyPaneWidthListeners();
    return { ...nextWs };
}

export function pruneStripPaneWidths(parentRootId: string, validPaneIds: ReadonlySet<string>): Record<string, number> {
    if (!isSafeRecordKey(parentRootId)) return {};
    const storageKey = ensurePaneWidthsCacheLoaded(false);
    if (!storageKey) return {};
    const existing = cachedPaneWidthsByRoot[parentRootId];
    if (!existing) return {};
    let changed = false;
    const nextWs: Record<string, number> = {};
    for (const [paneId, width] of Object.entries(existing)) {
        if (validPaneIds.has(paneId)) {
            nextWs[paneId] = width;
        } else {
            changed = true;
        }
    }
    if (!changed) return { ...existing };
    delete cachedPaneWidthsByRoot[parentRootId];
    if (Object.keys(nextWs).length > 0) {
        cachedPaneWidthsByRoot[parentRootId] = nextWs;
    }
    cachedWorkspaceSnapshots.delete(parentRootId);
    writeAllStripPaneWidths(storageKey, cachedPaneWidthsByRoot);
    notifyPaneWidthListeners();
    return { ...nextWs };
}

export function resetStripPaneWidthsForTest(): void {
    const prevKey = cachedPaneWidthsStorageKey;
    const currentKey = resolvePaneWidthsStorageKey(true);
    cachedPaneWidthsStorageKey = null;
    cachedPaneWidthsByRoot = {};
    cachedWorkspaceSnapshots.clear();
    if (typeof window !== 'undefined') {
        try {
            if (prevKey) window.localStorage?.removeItem(prevKey);
            if (currentKey) window.localStorage?.removeItem(currentKey);
        } catch {
            // Ignore storage errors in tests.
        }
    }
    notifyPaneWidthListeners();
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
        paneWidthOverrides?: Readonly<Record<string, number>>;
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
    const paneWidthOverrides = options?.paneWidthOverrides;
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
            hasCustomWidth: false,
            canWiden: false,
            minResizeWidth: safeWidth,
            maxResizeWidth: safeWidth,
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
    const evenWidth = paneCount > 1 && safeWidth > 0
        ? Math.floor((safeWidth - gap * (paneCount - 1)) / paneCount)
        : safeWidth;
    const adaptiveMinUpperBound = sizing === 'adaptive' && paneCount > 1 && safeWidth > 0
        ? Math.max(baseColWidth, evenWidth + 240)
        : baseColWidth;

    const activeCustomWidths = new Map<string, number>();
    if (paneWidthOverrides && paneCount > 1) {
        for (const leaf of orderedLeaves) {
            const rawOverride = paneWidthOverrides[leaf.id];
            if (typeof rawOverride !== 'number' || !Number.isFinite(rawOverride)) continue;
            const isMain = leaf.tabIds.includes(mainTabId);
            const bounds = resolveStripPaneResizeBounds({
                isMain,
                pinMainActive,
                stageWidth: safeWidth,
                minUpperBound: adaptiveMinUpperBound,
            });
            activeCustomWidths.set(
                leaf.id,
                Math.max(bounds.minWidth, Math.min(bounds.maxWidth, Math.round(rawOverride))),
            );
        }
    }
    const activeWidenedIds = new Set<string>();
    if (widenedPaneIds && paneCount > 1) {
        for (const leaf of orderedLeaves) {
            if (widenedPaneIds.has(leaf.id) && !activeCustomWidths.has(leaf.id)) {
                activeWidenedIds.add(leaf.id);
            }
        }
    }
    const widenedCount = activeWidenedIds.size;

    let effectiveBaseWidth = baseColWidth;
    if (paneCount === 1) {
        effectiveBaseWidth = safeWidth;
    } else if (sizing === 'adaptive' && safeWidth > 0) {
        if (activeCustomWidths.size > 0) {
            if (paneCount === 2 && activeCustomWidths.size === 1 && widenedCount === 0) {
                // Classic 2-pane split divider feel: resizing pane #1 flexes pane #2 seamlessly down to baseColWidth.
                const [customWidth] = activeCustomWidths.values();
                const remaining = safeWidth - gap - customWidth;
                effectiveBaseWidth = Math.max(baseColWidth, remaining);
            } else {
                // With 3+ panes, keep standard panes anchored at their adaptive baseline so dragging a column
                // never shrinks columns to its left or introduces cursor-to-handle drift.
                effectiveBaseWidth = Math.max(baseColWidth, evenWidth);
            }
        } else if (widenedCount === 0 || evenWidth >= STRIP_WIDENED_TARGET_WIDTH) {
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

    // Guard pinned Main against choking the scrollable side track on narrow viewports when a wide columnWidth is chosen.
    const pinnedMainBaseWidth = pinMainActive && safeWidth > 0
        ? Math.min(
            effectiveBaseWidth,
            Math.max(Math.min(STRIP_MIN_COLUMN_WIDTH, Math.max(260, safeWidth)), Math.floor(safeWidth * 0.6)),
        )
        : effectiveBaseWidth;

    const computePaneMaxWide = (isMain: boolean, pinnedMainWidth?: number): number => {
        const paneBaseWidth = isMain && pinMainActive ? pinnedMainBaseWidth : effectiveBaseWidth;
        if (paneCount <= 1) return paneBaseWidth;
        if (isMain && pinMainActive) {
            return Math.round(Math.max(paneBaseWidth, Math.min(STRIP_WIDENED_TARGET_WIDTH, Math.floor(safeWidth * 0.6))));
        }
        const availForSide = pinMainActive
            ? Math.max(paneBaseWidth, safeWidth - (pinnedMainWidth ?? pinnedMainBaseWidth) - gap - 20)
            : Math.max(paneBaseWidth, safeWidth - 24);
        return Math.round(Math.max(paneBaseWidth, Math.min(STRIP_WIDENED_TARGET_WIDTH, availForSide)));
    };

    const resolvePaneSize = (
        leaf: SplitLeafNode,
        isMain: boolean,
        pinnedMainWidth?: number,
    ): {
        width: number;
        isWidened: boolean;
        hasCustomWidth: boolean;
        canWiden: boolean;
        minResizeWidth: number;
        maxResizeWidth: number;
    } => {
        const customWidth = activeCustomWidths.get(leaf.id);
        const paneBaseWidth = isMain && pinMainActive ? pinnedMainBaseWidth : effectiveBaseWidth;
        const bounds = resolveStripPaneResizeBounds({
            isMain,
            pinMainActive,
            stageWidth: safeWidth,
            minUpperBound: Math.max(adaptiveMinUpperBound, paneBaseWidth),
        });
        const maxWide = computePaneMaxWide(isMain, pinnedMainWidth);
        if (customWidth !== undefined) {
            const isWideCustom = customWidth >= STRIP_WIDENED_TARGET_WIDTH;
            const canWiden = isWideCustom || maxWide > customWidth + 8;
            return {
                width: customWidth,
                isWidened: false,
                hasCustomWidth: true,
                canWiden,
                minResizeWidth: bounds.minWidth,
                maxResizeWidth: bounds.maxWidth,
            };
        }
        const canWiden = maxWide > paneBaseWidth + 8;
        const requestedWide = activeWidenedIds.has(leaf.id);
        if (!requestedWide || !canWiden) {
            return {
                width: paneBaseWidth,
                isWidened: false,
                hasCustomWidth: false,
                canWiden,
                minResizeWidth: bounds.minWidth,
                maxResizeWidth: bounds.maxWidth,
            };
        }
        return {
            width: maxWide,
            isWidened: true,
            hasCustomWidth: false,
            canWiden: true,
            minResizeWidth: bounds.minWidth,
            maxResizeWidth: bounds.maxWidth,
        };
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
            hasCustomWidth: mainSized.hasCustomWidth,
            canWiden: mainSized.canWiden,
            minResizeWidth: mainSized.minResizeWidth,
            maxResizeWidth: mainSized.maxResizeWidth,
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
                hasCustomWidth: sized.hasCustomWidth,
                canWiden: sized.canWiden,
                minResizeWidth: sized.minResizeWidth,
                maxResizeWidth: sized.maxResizeWidth,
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
                hasCustomWidth: sized.hasCustomWidth,
                canWiden: sized.canWiden,
                minResizeWidth: sized.minResizeWidth,
                maxResizeWidth: sized.maxResizeWidth,
                isMaximized: false,
            };
            orderedPanes.push(rect);
            if (isMain) mainRect = rect;
            else sideRects.push(rect);
            sideCursor += sized.width + gap;
        });
    }

    // In adaptive mode with 3+ panes, if narrowing a column leaves trailing slack on the right,
    // expand only the rightmost non-custom column so the viewport stays filled without shifting any left column.
    let sideContentWidth = Math.max(0, sideCursor > 0 ? sideCursor - gap : 0);
    if (
        sizing === 'adaptive'
        && paneCount >= 3
        && activeCustomWidths.size > 0
        && widenedCount === 0
        && safeWidth > 0
        && sideContentWidth < sideScrollWidth
    ) {
        const lastRect = orderedPanes.at(-1);
        if (lastRect && !lastRect.hasCustomWidth && !lastRect.isWidened && !(lastRect.isMain && pinMainActive)) {
            const slack = sideScrollWidth - sideContentWidth;
            lastRect.width += slack;
            lastRect.maxResizeWidth = Math.max(lastRect.maxResizeWidth, lastRect.width);
            sideContentWidth += slack;
        }
    }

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
    if (isOverflowing && !shouldShowAppend && paneCount > 1) {
        // Reserve trailing handle gutter when overflowing at maxLeaves (no append slot) so the rightmost column stays resizable.
        sideContentWidth += gap;
    }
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
        const visibleThreshold = Math.min(rect.width * 0.42, Math.max(24, layout.sideScrollWidth * 0.42), 120);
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
            // Never overshoot past the column's own left edge when the pane is wider than sideScrollWidth.
            if (rect.width >= layout.sideScrollWidth) {
                return Math.max(0, Math.min(maxScroll, rect.scrollX));
            }
            // Snap to the earliest column start that keeps the target pane fully visible so
            // `scroll-snap-type: x proximity` never pulls a newly revealed pane backward.
            const minRequired = rect.scrollX + rect.width - layout.sideScrollWidth;
            const scrollable = layout.orderedPanes.filter(item => !(item.isMain && layout.pinMainActive));
            const snapCandidate = scrollable.find(item => item.scrollX >= minRequired && item.scrollX <= rect.scrollX);
            const target = snapCandidate ? snapCandidate.scrollX : Math.min(rect.scrollX, minRequired);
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
