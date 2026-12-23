export const MAIN_SESSION_TAB_ID = 'main-session';
export const MAIN_SESSION_PANE_ID = 'pane-main';

export const SPLIT_RATIO_MIN = 0.18;
export const SPLIT_RATIO_MAX = 0.82;
export const SPLIT_MAX_LEAVES = 6;
/** Higher leaf ceiling when the stage renders as a horizontal scrollable strip instead of squeezing all panes into one viewport. */
export const SPLIT_STRIP_MAX_LEAVES = 12;
export const SPLIT_DEFAULT_GAP = 10;
export const SPLIT_MIN_PANE_WIDTH = 220;
export const SPLIT_MIN_PANE_HEIGHT = 160;
/** Relaxed hard floor used only when container space cannot satisfy standard minima (V3R2-P2-9). */
export const SPLIT_HARD_MIN_PANE_WIDTH = 120;
export const SPLIT_HARD_MIN_PANE_HEIGHT = 88;

export type SplitDirection = 'horizontal' | 'vertical';
export type SplitDropZone = 'left' | 'right' | 'top' | 'bottom' | 'center';
export type SplitPlacement = 'before' | 'after';

export type SplitLeafNode = {
    type: 'leaf';
    id: string;
    tabIds: string[];
    activeTabId: string | null;
};

export type SplitBranchNode = {
    type: 'split';
    id: string;
    direction: SplitDirection;
    /** Fraction of available axis (0.18..0.82) allocated to `first`. */
    ratio: number;
    first: SplitPaneNode;
    second: SplitPaneNode;
};

export type SplitPaneNode = SplitLeafNode | SplitBranchNode;

export type SplitLeafRect = {
    pane: SplitLeafNode;
    x: number;
    y: number;
    width: number;
    height: number;
};

export type SplitDividerRect = {
    splitId: string;
    direction: SplitDirection;
    x: number;
    y: number;
    width: number;
    height: number;
    branchX: number;
    branchY: number;
    branchWidth: number;
    branchHeight: number;
    ratio: number;
    /** Effective lower/upper ratio bounds for this divider at current viewport dimensions (V3R2-P2-9). */
    minRatio: number;
    maxRatio: number;
    /** False when zero resize slack remains even after relaxing floors, preventing dead ratio writes (V3R2-P2-9). */
    resizable: boolean;
};

export function areSplitTreesEqual(a: SplitPaneNode, b: SplitPaneNode): boolean {
    if (a === b) return true;
    if (a.type !== b.type || a.id !== b.id) return false;
    if (a.type === 'leaf' && b.type === 'leaf') {
        return a.activeTabId === b.activeTabId
            && a.tabIds.length === b.tabIds.length
            && a.tabIds.every((id, idx) => id === b.tabIds[idx]);
    }
    if (a.type === 'split' && b.type === 'split') {
        return a.direction === b.direction
            && a.ratio === b.ratio
            && areSplitTreesEqual(a.first, b.first)
            && areSplitTreesEqual(a.second, b.second);
    }
    return false;
}

export type SplitLayoutResult = {
    leaves: SplitLeafRect[];
    dividers: SplitDividerRect[];
};

export function clampSplitRatio(ratio: number): number {
    if (!Number.isFinite(ratio)) return 0.5;
    return Math.min(SPLIT_RATIO_MAX, Math.max(SPLIT_RATIO_MIN, Math.round(ratio * 1000) / 1000));
}

export function createInitialSplitTree(mainTabId = MAIN_SESSION_TAB_ID): SplitLeafNode {
    return {
        type: 'leaf',
        id: MAIN_SESSION_PANE_ID,
        tabIds: [mainTabId],
        activeTabId: mainTabId,
    };
}

export function isSplitPaneNode(value: unknown, depth = 0): value is SplitPaneNode {
    if (depth > 16 || !value || typeof value !== 'object') return false;
    const candidate = value as Record<string, unknown>;
    if (candidate.type === 'leaf') {
        return typeof candidate.id === 'string'
            && candidate.id.length > 0
            && Array.isArray(candidate.tabIds)
            && candidate.tabIds.every((item: unknown) => typeof item === 'string' && item.length > 0)
            && (candidate.activeTabId === null || typeof candidate.activeTabId === 'string');
    }
    if (candidate.type === 'split') {
        return typeof candidate.id === 'string'
            && candidate.id.length > 0
            && (candidate.direction === 'horizontal' || candidate.direction === 'vertical')
            && typeof candidate.ratio === 'number'
            && Number.isFinite(candidate.ratio)
            && isSplitPaneNode(candidate.first, depth + 1)
            && isSplitPaneNode(candidate.second, depth + 1);
    }
    return false;
}

export function listLeaves(root: SplitPaneNode): SplitLeafNode[] {
    if (root.type === 'leaf') return [root];
    return [...listLeaves(root.first), ...listLeaves(root.second)];
}

export function findPaneById(root: SplitPaneNode, paneId: string): SplitLeafNode | null {
    if (root.type === 'leaf') return root.id === paneId ? root : null;
    return findPaneById(root.first, paneId) ?? findPaneById(root.second, paneId);
}

export function findPaneByTabId(root: SplitPaneNode, tabId: string): SplitLeafNode | null {
    if (root.type === 'leaf') return root.tabIds.includes(tabId) ? root : null;
    return findPaneByTabId(root.first, tabId) ?? findPaneByTabId(root.second, tabId);
}

export function hasMultiplePanes(root: SplitPaneNode): boolean {
    return root.type === 'split';
}

function collapseEmpty(node: SplitPaneNode): SplitPaneNode | null {
    if (node.type === 'leaf') {
        if (node.tabIds.length === 0) return null;
        const activeTabId = node.activeTabId && node.tabIds.includes(node.activeTabId)
            ? node.activeTabId
            : node.tabIds[0];
        return activeTabId === node.activeTabId ? node : { ...node, activeTabId };
    }
    const first = collapseEmpty(node.first);
    const second = collapseEmpty(node.second);
    if (!first && !second) return null;
    if (!first) return second;
    if (!second) return first;
    const ratio = clampSplitRatio(node.ratio);
    if (first === node.first && second === node.second && ratio === node.ratio) return node;
    return { ...node, ratio, first, second };
}

/**
 * Enforces every structural invariant on a split tree:
 * - Every tab ID appears in at most one leaf and must be in `validTabIds` (or `mainTabId`).
 * - `mainTabId` always exists in the tree.
 * - Any valid tab missing from the tree is placed into a secondary leaf (splitting
 *   horizontally beside Main if only Main exists, or appending to the first non-main leaf).
 * - Empty leaves collapse automatically; duplicate pane/split IDs are avoided.
 */
export function normalizeSplitTree(
    root: SplitPaneNode | null | undefined,
    validSideTabIds: readonly string[],
    options?: {
        mainTabId?: string;
        createId?: (prefix: string) => string;
        autoSplitOnSideTabs?: boolean;
    },
): SplitPaneNode {
    const mainTabId = options?.mainTabId ?? MAIN_SESSION_TAB_ID;
    const createId = options?.createId ?? ((prefix: string) => `${prefix}-${Math.random().toString(36).slice(2, 10)}`);
    const autoSplitOnSideTabs = options?.autoSplitOnSideTabs ?? true;
    const allowed = new Set<string>([mainTabId, ...validSideTabIds]);
    const seenTabs = new Set<string>();
    const seenNodes = new Set<string>();

    const prune = (node: SplitPaneNode): SplitPaneNode => {
        const safeId = seenNodes.has(node.id) ? createId(node.type === 'leaf' ? 'pane' : 'split') : node.id;
        seenNodes.add(safeId);
        if (node.type === 'leaf') {
            const tabIds: string[] = [];
            for (const id of node.tabIds) {
                if (!allowed.has(id) || seenTabs.has(id)) continue;
                seenTabs.add(id);
                tabIds.push(id);
            }
            const activeTabId = node.activeTabId && tabIds.includes(node.activeTabId)
                ? node.activeTabId
                : (tabIds[0] ?? null);
            const sameTabs = tabIds.length === node.tabIds.length && tabIds.every((id, idx) => id === node.tabIds[idx]);
            if (safeId === node.id && sameTabs && activeTabId === node.activeTabId) {
                return node;
            }
            return { type: 'leaf', id: safeId, tabIds, activeTabId };
        }
        const ratio = clampSplitRatio(node.ratio);
        const first = prune(node.first);
        const second = prune(node.second);
        if (safeId === node.id && ratio === node.ratio && first === node.first && second === node.second) {
            return node;
        }
        return {
            type: 'split',
            id: safeId,
            direction: node.direction,
            ratio,
            first,
            second,
        };
    };

    let next: SplitPaneNode = root && isSplitPaneNode(root)
        ? (collapseEmpty(prune(root)) ?? createInitialSplitTree(mainTabId))
        : createInitialSplitTree(mainTabId);

    // Ensure mainTabId is always present in the tree.
    if (!findPaneByTabId(next, mainTabId)) {
        const firstLeaf = listLeaves(next)[0];
        next = updateLeaf(next, firstLeaf.id, leaf => ({
            ...leaf,
            tabIds: [mainTabId, ...leaf.tabIds],
            activeTabId: leaf.activeTabId ?? mainTabId,
        }));
    }

    // Place any missing valid side tabs cleanly.
    const missingSideTabs = validSideTabIds.filter(id => id !== mainTabId && !findPaneByTabId(next, id));
    if (missingSideTabs.length > 0) {
        const leaves = listLeaves(next);
        const nonMainLeaf = leaves.find(leaf => !leaf.tabIds.includes(mainTabId));
        if (nonMainLeaf) {
            next = updateLeaf(next, nonMainLeaf.id, leaf => ({
                ...leaf,
                tabIds: [...leaf.tabIds, ...missingSideTabs],
                activeTabId: leaf.activeTabId ?? missingSideTabs[0],
            }));
        } else if (autoSplitOnSideTabs && leaves.length === 1) {
            const onlyLeaf = leaves[0];
            next = {
                type: 'split',
                id: createId('split'),
                direction: 'horizontal',
                ratio: 0.52,
                first: onlyLeaf,
                second: {
                    type: 'leaf',
                    id: createId('pane'),
                    tabIds: [...missingSideTabs],
                    activeTabId: missingSideTabs[0],
                },
            };
        } else {
            const fallbackLeaf = leaves[leaves.length - 1];
            next = updateLeaf(next, fallbackLeaf.id, leaf => ({
                ...leaf,
                tabIds: [...leaf.tabIds, ...missingSideTabs],
                activeTabId: leaf.activeTabId ?? missingSideTabs[0],
            }));
        }
    }

    return collapseEmpty(next) ?? createInitialSplitTree(mainTabId);
}

function updateLeaf(
    node: SplitPaneNode,
    paneId: string,
    updater: (leaf: SplitLeafNode) => SplitLeafNode,
): SplitPaneNode {
    if (node.type === 'leaf') {
        return node.id === paneId ? updater(node) : node;
    }
    const first = updateLeaf(node.first, paneId, updater);
    const second = updateLeaf(node.second, paneId, updater);
    if (first === node.first && second === node.second) return node;
    return { ...node, first, second };
}

function replaceLeafWithNode(
    node: SplitPaneNode,
    paneId: string,
    replacement: (leaf: SplitLeafNode) => SplitPaneNode,
): SplitPaneNode {
    if (node.type === 'leaf') {
        return node.id === paneId ? replacement(node) : node;
    }
    const first = replaceLeafWithNode(node.first, paneId, replacement);
    const second = replaceLeafWithNode(node.second, paneId, replacement);
    if (first === node.first && second === node.second) return node;
    return { ...node, first, second };
}

/** Retire only the frame. Surviving tabs move behind the destination's current tab; optional disposable tabs are dropped. */
export function mergeSidePane(
    root: SplitPaneNode,
    sourceId: string,
    destinationId: string,
    discardTabIds?: ReadonlySet<string>,
): SplitPaneNode {
    const source = findPaneById(root, sourceId);
    const destination = findPaneById(root, destinationId);
    if (!source || !destination || source === destination
        || source.tabIds.includes(MAIN_SESSION_TAB_ID) || destination.tabIds.includes(MAIN_SESSION_TAB_ID)) return root;
    const survivingSourceTabIds = discardTabIds && discardTabIds.size > 0
        ? source.tabIds.filter(tabId => !discardTabIds.has(tabId))
        : source.tabIds;
    const merged = survivingSourceTabIds.length > 0
        ? updateLeaf(root, destinationId, leaf => ({
            ...leaf,
            tabIds: [...leaf.tabIds, ...survivingSourceTabIds.filter(tabId => !leaf.tabIds.includes(tabId))],
        }))
        : root;
    return collapseEmpty(updateLeaf(merged, sourceId, leaf => ({ ...leaf, tabIds: [], activeTabId: null }))) ?? root;
}

export function setPaneActiveTab(root: SplitPaneNode, paneId: string, tabId: string): SplitPaneNode {
    return updateLeaf(root, paneId, leaf => (
        leaf.tabIds.includes(tabId) && leaf.activeTabId !== tabId
            ? { ...leaf, activeTabId: tabId }
            : leaf
    ));
}

export function activateTabInTree(root: SplitPaneNode, tabId: string): SplitPaneNode {
    const owner = findPaneByTabId(root, tabId);
    if (!owner) return root;
    return setPaneActiveTab(root, owner.id, tabId);
}

/**
 * Adds a tab into a specific leaf, or splits beside Main if only the Main leaf exists.
 * If the tab already lives in the tree, simply activates it in its current leaf.
 */
export function openTabInSplitTree(
    root: SplitPaneNode,
    tabId: string,
    options?: {
        targetPaneId?: string;
        mainTabId?: string;
        createId?: (prefix: string) => string;
        defaultSplitDirection?: SplitDirection;
        defaultRatio?: number;
    },
): { root: SplitPaneNode; paneId: string } {
    const mainTabId = options?.mainTabId ?? MAIN_SESSION_TAB_ID;
    const createId = options?.createId ?? ((prefix: string) => `${prefix}-${Math.random().toString(36).slice(2, 10)}`);
    const existing = findPaneByTabId(root, tabId);
    if (existing) {
        return { root: setPaneActiveTab(root, existing.id, tabId), paneId: existing.id };
    }

    if (options?.targetPaneId) {
        const target = findPaneById(root, options.targetPaneId);
        if (target) {
            const next = updateLeaf(root, target.id, leaf => ({
                ...leaf,
                tabIds: [...leaf.tabIds, tabId],
                activeTabId: tabId,
            }));
            return { root: next, paneId: target.id };
        }
    }

    const leaves = listLeaves(root);
    const nonMainLeaf = leaves.find(leaf => !leaf.tabIds.includes(mainTabId));
    if (nonMainLeaf) {
        const next = updateLeaf(root, nonMainLeaf.id, leaf => ({
            ...leaf,
            tabIds: [...leaf.tabIds, tabId],
            activeTabId: tabId,
        }));
        return { root: next, paneId: nonMainLeaf.id };
    }

    // Only Main leaf exists: auto-split cleanly into left/right (or requested direction).
    const mainLeaf = leaves[0];
    const newPaneId = createId('pane');
    const next: SplitBranchNode = {
        type: 'split',
        id: createId('split'),
        direction: options?.defaultSplitDirection ?? 'horizontal',
        ratio: clampSplitRatio(options?.defaultRatio ?? 0.52),
        first: mainLeaf,
        second: {
            type: 'leaf',
            id: newPaneId,
            tabIds: [tabId],
            activeTabId: tabId,
        },
    };
    return { root: next, paneId: newPaneId };
}

/**
 * Splits `sourcePaneId` into a `SplitBranchNode` preserving `sourcePaneId`'s ID
 * so existing React subtrees never unmount, and mounts `[newTabId]` in the new sibling leaf.
 */
export function splitPaneWithNewTab(
    root: SplitPaneNode,
    sourcePaneId: string,
    direction: SplitDirection,
    newTabId: string,
    options?: {
        placement?: SplitPlacement;
        ratio?: number;
        createId?: (prefix: string) => string;
        maxLeaves?: number;
    },
): { root: SplitPaneNode; paneId: string } {
    const createId = options?.createId ?? ((prefix: string) => `${prefix}-${Math.random().toString(36).slice(2, 10)}`);
    const maxLeaves = options?.maxLeaves ?? SPLIT_MAX_LEAVES;
    const target = findPaneById(root, sourcePaneId);
    if (!target) {
        return openTabInSplitTree(root, newTabId, { createId });
    }
    if (listLeaves(root).length >= maxLeaves) {
        // Respect max split leaf guard: append into target pane instead of creating tiny unusable panes.
        const next = updateLeaf(root, target.id, leaf => ({
            ...leaf,
            tabIds: leaf.tabIds.includes(newTabId) ? leaf.tabIds : [...leaf.tabIds, newTabId],
            activeTabId: newTabId,
        }));
        return { root: next, paneId: target.id };
    }

    const newPaneId = createId('pane');
    const newLeaf: SplitLeafNode = {
        type: 'leaf',
        id: newPaneId,
        tabIds: [newTabId],
        activeTabId: newTabId,
    };
    const placement = options?.placement ?? 'after';
    const ratio = clampSplitRatio(options?.ratio ?? 0.5);
    const next = replaceLeafWithNode(root, sourcePaneId, existingLeaf => ({
        type: 'split',
        id: createId('split'),
        direction,
        ratio,
        first: placement === 'before' ? newLeaf : existingLeaf,
        second: placement === 'before' ? existingLeaf : newLeaf,
    }));
    return { root: next, paneId: newPaneId };
}

/**
 * Computes the effective drop operation shared identically between drag preview overlays
 * and commit-time `moveTabInSplitTree` so preview and result never disagree (V3R1-P2-11):
 * - Returns `null` for no-op drops (same-pane center without reorder, sole-tab self-edge split,
 *   or edge split onto own pane when already at SPLIT_MAX_LEAVES).
 * - Preserves sole-tab relocations even at SPLIT_MAX_LEAVES (net leaf delta is 0).
 * - Falls back to `'center'` when splitting from a multi-tab pane would exceed SPLIT_MAX_LEAVES.
 */
export function resolveEffectiveDropZone(
    root: SplitPaneNode,
    tabId: string,
    targetPaneId: string,
    requestedZone: SplitDropZone,
    maxLeaves = SPLIT_MAX_LEAVES,
): SplitDropZone | null {
    const sourcePane = findPaneByTabId(root, tabId);
    const targetPane = findPaneById(root, targetPaneId);
    if (!sourcePane || !targetPane) return null;

    if (requestedZone === 'center') {
        return sourcePane.id === targetPane.id ? null : 'center';
    }

    if (sourcePane.id === targetPane.id && sourcePane.tabIds.length <= 1) {
        return null;
    }

    const willCreateNetNewLeaf = sourcePane.tabIds.length > 1;
    if (willCreateNetNewLeaf && listLeaves(root).length >= maxLeaves) {
        return sourcePane.id === targetPane.id ? null : 'center';
    }

    return requestedZone;
}

/**
 * Moves an existing tab across panes or splits `targetPaneId` on one of its 4 edges.
 * Enforces self-split prevention and shares effective drop semantics with previews (V3R1-P2-11).
 */
export function moveTabInSplitTree(
    root: SplitPaneNode,
    tabId: string,
    targetPaneId: string,
    zone: SplitDropZone,
    options?: {
        insertIndex?: number;
        createId?: (prefix: string) => string;
        maxLeaves?: number;
    },
): { root: SplitPaneNode; paneId: string; moved: boolean } {
    const createId = options?.createId ?? ((prefix: string) => `${prefix}-${Math.random().toString(36).slice(2, 10)}`);
    const maxLeaves = options?.maxLeaves ?? SPLIT_MAX_LEAVES;
    const sourcePane = findPaneByTabId(root, tabId);
    const targetPane = findPaneById(root, targetPaneId);
    if (!sourcePane || !targetPane) {
        return { root, paneId: sourcePane?.id ?? targetPaneId, moved: false };
    }

    // Same-pane tab reorder uses explicit insertIndex with zone === 'center'.
    if (zone === 'center' && sourcePane.id === targetPane.id) {
        const currentIdx = sourcePane.tabIds.indexOf(tabId);
        if (options?.insertIndex === undefined || options.insertIndex === currentIdx) {
            return { root: setPaneActiveTab(root, sourcePane.id, tabId), paneId: sourcePane.id, moved: false };
        }
        const nextIds = sourcePane.tabIds.filter(id => id !== tabId);
        const bounded = Math.max(0, Math.min(nextIds.length, options.insertIndex));
        nextIds.splice(bounded, 0, tabId);
        const next = updateLeaf(root, sourcePane.id, leaf => ({
            ...leaf,
            tabIds: nextIds,
            activeTabId: tabId,
        }));
        return { root: next, paneId: sourcePane.id, moved: true };
    }

    const effectiveZone = resolveEffectiveDropZone(root, tabId, targetPaneId, zone, maxLeaves);
    if (!effectiveZone) {
        return { root, paneId: sourcePane.id, moved: false };
    }

    if (effectiveZone === 'center') {
        // Move from sourcePane to targetPane's tab list.
        let next = updateLeaf(root, sourcePane.id, leaf => {
            const idx = leaf.tabIds.indexOf(tabId);
            const remaining = leaf.tabIds.filter(id => id !== tabId);
            const nextActive = leaf.activeTabId === tabId
                ? (remaining[Math.min(idx, remaining.length - 1)] ?? null)
                : leaf.activeTabId;
            return { ...leaf, tabIds: remaining, activeTabId: nextActive };
        });
        next = updateLeaf(next, targetPane.id, leaf => {
            const nextIds = leaf.tabIds.filter(id => id !== tabId);
            const idx = options?.insertIndex !== undefined
                ? Math.max(0, Math.min(nextIds.length, options.insertIndex))
                : nextIds.length;
            nextIds.splice(idx, 0, tabId);
            return { ...leaf, tabIds: nextIds, activeTabId: tabId };
        });
        const collapsed = collapseEmpty(next) ?? root;
        return { root: collapsed, paneId: targetPane.id, moved: true };
    }

    const direction: SplitDirection = effectiveZone === 'left' || effectiveZone === 'right' ? 'horizontal' : 'vertical';
    const placement: SplitPlacement = effectiveZone === 'left' || effectiveZone === 'top' ? 'before' : 'after';

    // 1. Remove tab from sourcePane first (keeping targetPane alive if it still has other tabs).
    const withoutSourceTab = updateLeaf(root, sourcePane.id, leaf => {
        const idx = leaf.tabIds.indexOf(tabId);
        const remaining = leaf.tabIds.filter(id => id !== tabId);
        const nextActive = leaf.activeTabId === tabId
            ? (remaining[Math.min(idx, remaining.length - 1)] ?? null)
            : leaf.activeTabId;
        return { ...leaf, tabIds: remaining, activeTabId: nextActive };
    });

    // 2. Collapse empty source pane (if sourcePane !== targetPane and sourcePane had only tabId).
    const afterCollapse = collapseEmpty(withoutSourceTab);
    if (!afterCollapse) {
        return { root, paneId: sourcePane.id, moved: false };
    }

    // 3. Split targetPane cleanly with [tabId].
    const splitResult = splitPaneWithNewTab(afterCollapse, targetPane.id, direction, tabId, {
        placement,
        ratio: 0.5,
        createId,
        maxLeaves,
    });
    return { root: splitResult.root, paneId: splitResult.paneId, moved: true };
}

/**
 * Swaps two leaves in-place inside the split tree, preserving every pane's ID, tabs, and branch ratios
 * so React subtrees never unmount while reordering columns left/right.
 */
export function reorderLeafInSplitTree(
    root: SplitPaneNode,
    paneId: string,
    direction: -1 | 1,
    options?: {
        mainTabId?: string;
        keepMainFixed?: boolean;
    },
): { root: SplitPaneNode; moved: boolean } {
    const mainTabId = options?.mainTabId ?? MAIN_SESSION_TAB_ID;
    const keepMainFixed = options?.keepMainFixed ?? true;
    const leaves = listLeaves(root);
    const candidates = keepMainFixed
        ? leaves.filter(leaf => !leaf.tabIds.includes(mainTabId))
        : leaves;
    const idx = candidates.findIndex(leaf => leaf.id === paneId);
    const targetIdx = idx + direction;
    if (idx < 0 || targetIdx < 0 || targetIdx >= candidates.length) {
        return { root, moved: false };
    }
    const sourceLeaf = candidates[idx];
    const targetLeaf = candidates[targetIdx];
    const swap = (node: SplitPaneNode): SplitPaneNode => {
        if (node.type === 'leaf') {
            if (node.id === sourceLeaf.id) return targetLeaf;
            if (node.id === targetLeaf.id) return sourceLeaf;
            return node;
        }
        const first = swap(node.first);
        const second = swap(node.second);
        if (first === node.first && second === node.second) return node;
        return { ...node, first, second };
    };
    return { root: swap(root), moved: true };
}

export function replaceTabIdInSplitTree(root: SplitPaneNode, oldTabId: string, newTabId: string): SplitPaneNode {
    if (oldTabId === newTabId) return root;
    const existingNew = findPaneByTabId(root, newTabId);
    let working = root;
    if (existingNew && !existingNew.tabIds.includes(oldTabId)) {
        // Coalesce duplicate auto-opened tab cleanly before renaming oldTabId.
        working = removeTabFromSplitTree(working, newTabId, MAIN_SESSION_TAB_ID);
    }
    const updated = replaceInNode(working, oldTabId, newTabId);
    return collapseEmpty(updated) ?? working;
}

function replaceInNode(node: SplitPaneNode, oldTabId: string, newTabId: string): SplitPaneNode {
    if (node.type === 'leaf') {
        if (!node.tabIds.includes(oldTabId)) return node;
        const deduped: string[] = [];
        for (const id of node.tabIds) {
            const mapped = id === oldTabId ? newTabId : id;
            if (!deduped.includes(mapped)) deduped.push(mapped);
        }
        return {
            ...node,
            tabIds: deduped,
            activeTabId: node.activeTabId === oldTabId ? newTabId : node.activeTabId,
        };
    }
    const first = replaceInNode(node.first, oldTabId, newTabId);
    const second = replaceInNode(node.second, oldTabId, newTabId);
    if (first === node.first && second === node.second) return node;
    return { ...node, first, second };
}

export function removeTabFromSplitTree(
    root: SplitPaneNode,
    tabId: string,
    mainTabId = MAIN_SESSION_TAB_ID,
): SplitPaneNode {
    if (tabId === mainTabId) return root;
    const owner = findPaneByTabId(root, tabId);
    if (!owner) return root;
    const removed = updateLeaf(root, owner.id, leaf => {
        const idx = leaf.tabIds.indexOf(tabId);
        const remaining = leaf.tabIds.filter(id => id !== tabId);
        const nextActive = leaf.activeTabId === tabId
            ? (remaining[Math.min(idx, remaining.length - 1)] ?? null)
            : leaf.activeTabId;
        return { ...leaf, tabIds: remaining, activeTabId: nextActive };
    });
    return collapseEmpty(removed) ?? createInitialSplitTree(mainTabId);
}

export function resizeSplitBranch(root: SplitPaneNode, splitId: string, nextRatio: number): SplitPaneNode {
    if (root.type === 'leaf') return root;
    if (root.id === splitId) {
        const clamped = clampSplitRatio(nextRatio);
        return clamped === root.ratio ? root : { ...root, ratio: clamped };
    }
    const first = resizeSplitBranch(root.first, splitId, nextRatio);
    const second = resizeSplitBranch(root.second, splitId, nextRatio);
    if (first === root.first && second === root.second) return root;
    return { ...root, first, second };
}

export function resetSplitBranchRatio(root: SplitPaneNode, splitId: string): SplitPaneNode {
    return resizeSplitBranch(root, splitId, 0.5);
}

/**
 * Computes pixel rects for every leaf and divider inside `(containerWidth, containerHeight)`.
 * Leaves are returned in stable `pane.id` order so flat React rendering never unmounts panes
 * when split structure changes.
 */
export function computeSplitLayout(
    root: SplitPaneNode,
    containerWidth: number,
    containerHeight: number,
    options?: {
        gap?: number;
        minPaneWidth?: number;
        minPaneHeight?: number;
        maximizedPaneId?: string | null;
    },
): SplitLayoutResult {
    const width = Math.max(0, Math.round(containerWidth));
    const height = Math.max(0, Math.round(containerHeight));
    const gap = options?.gap ?? SPLIT_DEFAULT_GAP;
    const minW = options?.minPaneWidth ?? SPLIT_MIN_PANE_WIDTH;
    const minH = options?.minPaneHeight ?? SPLIT_MIN_PANE_HEIGHT;

    if (options?.maximizedPaneId) {
        const target = findPaneById(root, options.maximizedPaneId);
        if (target) {
            return {
                leaves: [{ pane: target, x: 0, y: 0, width, height }],
                dividers: [],
            };
        }
    }

    const leaves: SplitLeafRect[] = [];
    const dividers: SplitDividerRect[] = [];

    // Precompute recursive subtree minimum width & height (including internal gaps) at both
    // standard and relaxed hard floors so nested splits honor minima when space allows, stay
    // visibly resizable in tight viewports, and mark genuinely zero-slack dividers non-resizable (V3R1-P2-5, V3R2-P2-9).
    const hardMinW = Math.min(minW, SPLIT_HARD_MIN_PANE_WIDTH);
    const hardMinH = Math.min(minH, SPLIT_HARD_MIN_PANE_HEIGHT);
    const minCache = new WeakMap<SplitPaneNode, { minWidth: number; minHeight: number; hardMinWidth: number; hardMinHeight: number }>();
    const getSubtreeMin = (node: SplitPaneNode): { minWidth: number; minHeight: number; hardMinWidth: number; hardMinHeight: number } => {
        const cached = minCache.get(node);
        if (cached) return cached;
        let result: { minWidth: number; minHeight: number; hardMinWidth: number; hardMinHeight: number };
        if (node.type === 'leaf') {
            result = { minWidth: minW, minHeight: minH, hardMinWidth: hardMinW, hardMinHeight: hardMinH };
        } else {
            const firstMin = getSubtreeMin(node.first);
            const secondMin = getSubtreeMin(node.second);
            result = node.direction === 'horizontal'
                ? {
                    minWidth: firstMin.minWidth + secondMin.minWidth + gap,
                    minHeight: Math.max(firstMin.minHeight, secondMin.minHeight),
                    hardMinWidth: firstMin.hardMinWidth + secondMin.hardMinWidth + gap,
                    hardMinHeight: Math.max(firstMin.hardMinHeight, secondMin.hardMinHeight),
                }
                : {
                    minWidth: Math.max(firstMin.minWidth, secondMin.minWidth),
                    minHeight: firstMin.minHeight + secondMin.minHeight + gap,
                    hardMinWidth: Math.max(firstMin.hardMinWidth, secondMin.hardMinWidth),
                    hardMinHeight: firstMin.hardMinHeight + secondMin.hardMinHeight + gap,
                };
        }
        minCache.set(node, result);
        return result;
    };

    const allocateAxis = (
        usable: number,
        ratio: number,
        firstMinReq: number,
        secondMinReq: number,
        firstHardMin: number,
        secondHardMin: number,
    ): { firstSpan: number; minRatio: number; maxRatio: number; resizable: boolean } => {
        if (usable <= 0) return { firstSpan: 0, minRatio: 0.5, maxRatio: 0.5, resizable: false };
        const clampedRatio = clampSplitRatio(ratio);
        const standardTotal = firstMinReq + secondMinReq;
        if (usable >= standardTotal) {
            const minSpan = firstMinReq;
            const maxSpan = usable - secondMinReq;
            const desired = Math.round(usable * clampedRatio);
            const firstSpan = Math.max(minSpan, Math.min(maxSpan, desired));
            const minRatio = Math.max(SPLIT_RATIO_MIN, Math.min(SPLIT_RATIO_MAX, minSpan / usable));
            const maxRatio = Math.max(minRatio, Math.min(SPLIT_RATIO_MAX, maxSpan / usable));
            return { firstSpan, minRatio, maxRatio, resizable: maxSpan - minSpan >= 2 && maxRatio - minRatio >= 0.005 };
        }
        // Standard floors exceed available space: relax to hard usable floors so dragging still
        // produces immediate visual changes when usable slack exists (V3R2-P2-9).
        const hardTotal = firstHardMin + secondHardMin;
        if (usable >= hardTotal) {
            const minSpan = firstHardMin;
            const maxSpan = usable - secondHardMin;
            const desired = Math.round(usable * clampedRatio);
            const firstSpan = Math.max(minSpan, Math.min(maxSpan, desired));
            const minRatio = Math.max(SPLIT_RATIO_MIN, Math.min(SPLIT_RATIO_MAX, minSpan / usable));
            const maxRatio = Math.max(minRatio, Math.min(SPLIT_RATIO_MAX, maxSpan / usable));
            return { firstSpan, minRatio, maxRatio, resizable: maxSpan - minSpan >= 2 && maxRatio - minRatio >= 0.005 };
        }
        // Even relaxed hard floors exceed container: allocate proportionally and disable resizing
        // so the divider never persists dead ratio mutations with no visual effect (V3R2-P2-9).
        const proportionalSpan = hardTotal > 0
            ? Math.max(0, Math.min(usable, Math.round(usable * (firstHardMin / hardTotal))))
            : Math.round(usable * 0.5);
        const fixedRatio = Math.max(SPLIT_RATIO_MIN, Math.min(SPLIT_RATIO_MAX, proportionalSpan / usable));
        return { firstSpan: proportionalSpan, minRatio: fixedRatio, maxRatio: fixedRatio, resizable: false };
    };

    const walk = (node: SplitPaneNode, x: number, y: number, w: number, h: number) => {
        if (node.type === 'leaf') {
            leaves.push({ pane: node, x, y, width: Math.max(0, w), height: Math.max(0, h) });
            return;
        }
        const firstMin = getSubtreeMin(node.first);
        const secondMin = getSubtreeMin(node.second);
        if (node.direction === 'horizontal') {
            const usable = Math.max(0, w - gap);
            const alloc = allocateAxis(
                usable,
                node.ratio,
                firstMin.minWidth,
                secondMin.minWidth,
                firstMin.hardMinWidth,
                secondMin.hardMinWidth,
            );
            const firstW = alloc.firstSpan;
            const secondW = Math.max(0, usable - firstW);
            dividers.push({
                splitId: node.id,
                direction: 'horizontal',
                x: x + firstW,
                y,
                width: gap,
                height: Math.max(0, h),
                branchX: x,
                branchY: y,
                branchWidth: w,
                branchHeight: h,
                ratio: usable > 0 ? firstW / usable : node.ratio,
                minRatio: alloc.minRatio,
                maxRatio: alloc.maxRatio,
                resizable: alloc.resizable,
            });
            walk(node.first, x, y, firstW, h);
            walk(node.second, x + firstW + gap, y, secondW, h);
        } else {
            const usable = Math.max(0, h - gap);
            const alloc = allocateAxis(
                usable,
                node.ratio,
                firstMin.minHeight,
                secondMin.minHeight,
                firstMin.hardMinHeight,
                secondMin.hardMinHeight,
            );
            const firstH = alloc.firstSpan;
            const secondH = Math.max(0, usable - firstH);
            dividers.push({
                splitId: node.id,
                direction: 'vertical',
                x,
                y: y + firstH,
                width: Math.max(0, w),
                height: gap,
                branchX: x,
                branchY: y,
                branchWidth: w,
                branchHeight: h,
                ratio: usable > 0 ? firstH / usable : node.ratio,
                minRatio: alloc.minRatio,
                maxRatio: alloc.maxRatio,
                resizable: alloc.resizable,
            });
            walk(node.first, x, y, w, firstH);
            walk(node.second, x, y + firstH + gap, w, secondH);
        }
    };

    walk(root, 0, 0, width, height);
    leaves.sort((a, b) => a.pane.id.localeCompare(b.pane.id));
    dividers.sort((a, b) => a.splitId.localeCompare(b.splitId));
    return { leaves, dividers };
}

/**
 * Classifies pointer position inside a pane rect into one of the 5 Orca drop zones:
 * top 25% / bottom 25% / left 25% / right 25% / center 50%.
 */
export function detectSplitDropZone(
    clientX: number,
    clientY: number,
    rect: { left: number; top: number; width: number; height: number },
    allowEdgeSplit = true,
): SplitDropZone {
    if (!allowEdgeSplit || rect.width <= 0 || rect.height <= 0) return 'center';
    const rx = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const ry = Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
    const edgeThreshold = 0.25;
    const distLeft = rx;
    const distRight = 1 - rx;
    const distTop = ry;
    const distBottom = 1 - ry;
    const minDist = Math.min(distLeft, distRight, distTop, distBottom);
    if (minDist >= edgeThreshold) return 'center';
    if (minDist === distTop) return 'top';
    if (minDist === distBottom) return 'bottom';
    if (minDist === distLeft) return 'left';
    return 'right';
}

export const BALANCED_RIGHT_TWO_COL_MIN_WIDTH = 1040;
export const BALANCED_RIGHT_TWO_ROW_MIN_HEIGHT = 480;
export const BALANCED_RIGHT_STACK_MIN_WIDTH = 760;

/**
 * Computes how many non-main panes fit comfortably beside Main for automatic subagent/delegation
 * tiling without producing cramped strips (stageWidth excludes the left sidebar:
 * >= 1040px -> 2x2; >= 760px -> 1x2; narrow -> 1).
 */
export function computeComfortableRightLeafCap(stageWidth?: number, stageHeight?: number): number {
    const width = typeof stageWidth === 'number' && Number.isFinite(stageWidth) && stageWidth > 0 ? stageWidth : 1200;
    const height = typeof stageHeight === 'number' && Number.isFinite(stageHeight) && stageHeight > 0 ? stageHeight : 900;
    const canTwoCols = width >= BALANCED_RIGHT_TWO_COL_MIN_WIDTH;
    const canTwoRows = height >= BALANCED_RIGHT_TWO_ROW_MIN_HEIGHT;
    if (canTwoCols && canTwoRows) return Math.min(4, SPLIT_MAX_LEAVES - 1);
    if (canTwoRows && width >= BALANCED_RIGHT_STACK_MIN_WIDTH) return Math.min(2, SPLIT_MAX_LEAVES - 1);
    return 1;
}

/**
 * Places a tab into a balanced right-side grid beside Main:
 * - Already present -> activates in its existing leaf (`didSplit: false`).
 * - No non-main leaves -> splits horizontally beside Main (`ratio: 0.48`).
 * - Below comfortable right-leaf cap & `SPLIT_MAX_LEAVES` -> splits the largest non-main leaf
 *   (vertical first for 1->2, then horizontal on top/bottom rows for 2->3->4 = symmetric 2x2).
 * - At capacity -> appends as a tab into the preferred/last non-main leaf (`didSplit: false`).
 */
export function placeTabInBalancedRightGrid(
    root: SplitPaneNode,
    tabId: string,
    options?: {
        mainTabId?: string;
        createId?: (prefix: string) => string;
        stageWidth?: number;
        stageHeight?: number;
        maxRightLeaves?: number;
        preferredFallbackPaneId?: string;
    },
): { root: SplitPaneNode; paneId: string; didSplit: boolean } {
    const mainTabId = options?.mainTabId ?? MAIN_SESSION_TAB_ID;
    const createId = options?.createId ?? ((prefix: string) => `${prefix}-${Math.random().toString(36).slice(2, 10)}`);

    const existing = findPaneByTabId(root, tabId);
    if (existing) {
        return { root: setPaneActiveTab(root, existing.id, tabId), paneId: existing.id, didSplit: false };
    }

    const leaves = listLeaves(root);
    const nonMainLeaves = leaves.filter(leaf => !leaf.tabIds.includes(mainTabId));
    if (nonMainLeaves.length === 0) {
        const opened = openTabInSplitTree(root, tabId, {
            mainTabId,
            createId,
            defaultSplitDirection: 'horizontal',
            defaultRatio: 0.48,
        });
        return { root: opened.root, paneId: opened.paneId, didSplit: true };
    }

    const fallbackLeaf = (
        options?.preferredFallbackPaneId
            ? nonMainLeaves.find(leaf => leaf.id === options.preferredFallbackPaneId)
            : undefined
    ) ?? nonMainLeaves[nonMainLeaves.length - 1];

    const appendToFallback = (): { root: SplitPaneNode; paneId: string; didSplit: boolean } => {
        const next = updateLeaf(root, fallbackLeaf.id, leaf => ({
            ...leaf,
            tabIds: leaf.tabIds.includes(tabId) ? leaf.tabIds : [...leaf.tabIds, tabId],
            activeTabId: tabId,
        }));
        return { root: next, paneId: fallbackLeaf.id, didSplit: false };
    };

    const cap = Math.max(
        1,
        Math.min(
            options?.maxRightLeaves ?? computeComfortableRightLeafCap(options?.stageWidth, options?.stageHeight),
            SPLIT_MAX_LEAVES - 1,
        ),
    );
    if (leaves.length >= SPLIT_MAX_LEAVES || nonMainLeaves.length >= cap) {
        return appendToFallback();
    }

    const stageW = typeof options?.stageWidth === 'number' && Number.isFinite(options.stageWidth) && options.stageWidth > 0
        ? options.stageWidth
        : 1520;
    const stageH = typeof options?.stageHeight === 'number' && Number.isFinite(options.stageHeight) && options.stageHeight > 0
        ? options.stageHeight
        : 900;
    const layout = computeSplitLayout(root, stageW, stageH);
    const nonMainRects = layout.leaves.filter(rect => !rect.pane.tabIds.includes(mainTabId));
    if (nonMainRects.length === 0) {
        return appendToFallback();
    }

    // Pick the largest-area right-side leaf; tie-break top-to-bottom, then left-to-right.
    nonMainRects.sort((a, b) => {
        const areaDiff = (b.width * b.height) - (a.width * a.height);
        if (Math.abs(areaDiff) > 4) return areaDiff;
        if (a.y !== b.y) return a.y - b.y;
        return a.x - b.x;
    });

    const minSplitW = SPLIT_MIN_PANE_WIDTH * 2 + SPLIT_DEFAULT_GAP;
    const minSplitH = SPLIT_MIN_PANE_HEIGHT * 2 + SPLIT_DEFAULT_GAP;

    for (const candidate of nonMainRects) {
        const canHorizontal = candidate.width >= minSplitW;
        const canVertical = candidate.height >= minSplitH;
        if (!canHorizontal && !canVertical) continue;

        let direction: SplitDirection;
        if (nonMainLeaves.length === 1) {
            // On wide 2x2-capable stages (cap >= 4), split 1 -> 2 horizontally first so the
            // two tasks sit side-by-side at full height and subsequent 3 -> 4 splits build
            // top row [1 | 2], bottom row [3 | 4] in natural reading order.
            // On medium stages (cap === 2), stack 1 -> 2 vertically.
            if (canHorizontal && (cap >= 4 || !canVertical || candidate.width > candidate.height * 1.4)) {
                direction = 'horizontal';
            } else {
                direction = 'vertical';
            }
        } else if (canHorizontal && (!canVertical || candidate.width >= candidate.height)) {
            direction = 'horizontal';
        } else {
            direction = 'vertical';
        }

        const split = splitPaneWithNewTab(root, candidate.pane.id, direction, tabId, {
            placement: 'after',
            ratio: 0.5,
            createId,
        });
        let nextRoot = split.root;
        // When the right area expands into 2 side-by-side columns and the root split is still
        // at an untouched default single-column ratio beside Main (0.44..0.54), rebalance to
        // give the 2-column right grid comfortable per-column width (~360-385px) while keeping
        // Main readable (~36%).
        if (
            direction === 'horizontal'
            && nextRoot.type === 'split'
            && nextRoot.direction === 'horizontal'
            && nextRoot.first.type === 'leaf'
            && nextRoot.first.tabIds.includes(mainTabId)
            && nextRoot.ratio >= 0.44
            && nextRoot.ratio <= 0.54
        ) {
            nextRoot = {
                ...nextRoot,
                ratio: clampSplitRatio(0.36),
            };
        }
        return { root: nextRoot, paneId: split.paneId, didSplit: true };
    }

    return appendToFallback();
}
