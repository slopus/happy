import { describe, expect, it } from 'vitest';
import {
    computeComfortableRightLeafCap,
    computeSplitLayout,
    createInitialSplitTree,
    detectSplitDropZone,
    findPaneByTabId,
    listLeaves,
    MAIN_SESSION_PANE_ID,
    MAIN_SESSION_TAB_ID,
    moveTabInSplitTree,
    normalizeSplitTree,
    openTabInSplitTree,
    placeTabInBalancedRightGrid,
    removeTabFromSplitTree,
    reorderLeafInSplitTree,
    replaceTabIdInSplitTree,
    resetSplitBranchRatio,
    resizeSplitBranch,
    resolveEffectiveDropZone,
    SPLIT_MAX_LEAVES,
    SPLIT_MIN_PANE_HEIGHT,
    SPLIT_MIN_PANE_WIDTH,
    SPLIT_STRIP_MAX_LEAVES,
    splitPaneWithNewTab,
    type SplitPaneNode,
} from './splitPaneTree';

function makeIdGen() {
    let seq = 0;
    return (prefix: string) => `${prefix}-${++seq}`;
}

describe('splitPaneTree (Orca full-stage recursive horizontal + vertical splits)', () => {
    it('auto-splits horizontally beside Main when opening the first side tab, then supports vertical split and divider math', () => {
        const createId = makeIdGen();
        let root: SplitPaneNode = createInitialSplitTree();
        expect(listLeaves(root)).toHaveLength(1);

        // First side tab splits horizontally (左右分屏) preserving pane-main ID
        const opened = openTabInSplitTree(root, 'sc-1', { createId });
        root = opened.root;
        expect(root.type).toBe('split');
        if (root.type !== 'split') throw new Error('expected split');
        expect(root.direction).toBe('horizontal');
        expect(root.first.type === 'leaf' && root.first.id).toBe(MAIN_SESSION_PANE_ID);
        expect(root.second.type === 'leaf' && root.second.tabIds).toEqual(['sc-1']);

        // Split the right pane vertically (上下分屏) with a second tab
        const vert = splitPaneWithNewTab(root, opened.paneId, 'vertical', 'sc-2', { createId });
        root = vert.root;
        expect(listLeaves(root)).toHaveLength(3);

        // Compute pixel layout at 1200x800 with 10px gap
        const layout = computeSplitLayout(root, 1200, 800, { gap: 10 });
        expect(layout.leaves).toHaveLength(3);
        expect(layout.dividers).toHaveLength(2);
        const hDiv = layout.dividers.find(d => d.direction === 'horizontal')!;
        const vDiv = layout.dividers.find(d => d.direction === 'vertical')!;
        expect(hDiv.width).toBe(10);
        expect(hDiv.height).toBe(800);
        expect(vDiv.height).toBe(10);
        expect(vDiv.width).toBeGreaterThan(200);

        // Resizing & resetting divider ratios stay clamped
        root = resizeSplitBranch(root, hDiv.splitId, 0.99);
        const resized = computeSplitLayout(root, 1200, 800, { gap: 10 });
        expect(resized.dividers.find(d => d.splitId === hDiv.splitId)!.ratio).toBeLessThanOrEqual(0.82);
        root = resetSplitBranchRatio(root, hDiv.splitId);
        const reset = computeSplitLayout(root, 1200, 800, { gap: 10 });
        expect(reset.dividers.find(d => d.splitId === hDiv.splitId)!.ratio).toBeCloseTo(0.5, 2);
    });

    it('supports dragging Main or Side Chat tabs to top/bottom/left/right/center with self-split guard and auto-collapse', () => {
        const createId = makeIdGen();
        let root: SplitPaneNode = createInitialSplitTree();
        const opened = openTabInSplitTree(root, 'sc-1', { createId });
        root = opened.root;

        // Dragging sole tab sc-1 onto its own pane edge is a clean no-op
        const selfSplit = moveTabInSplitTree(root, 'sc-1', opened.paneId, 'bottom', { createId });
        expect(selfSplit.moved).toBe(false);
        expect(listLeaves(selfSplit.root)).toHaveLength(2);

        // Dragging sc-1 onto the BOTTOM edge of Main Chat converts horizontal split -> vertical split (主对话在上，侧聊在下!)
        const toBottom = moveTabInSplitTree(root, 'sc-1', MAIN_SESSION_PANE_ID, 'bottom', { createId });
        expect(toBottom.moved).toBe(true);
        root = toBottom.root;
        expect(root.type).toBe('split');
        if (root.type !== 'split') throw new Error('expected split');
        expect(root.direction).toBe('vertical');
        expect(root.first.type === 'leaf' && root.first.tabIds).toEqual([MAIN_SESSION_TAB_ID]);
        expect(root.second.type === 'leaf' && root.second.tabIds).toEqual(['sc-1']);

        // Dragging sc-1 onto CENTER of Main merges both tabs into one pane and collapses the split
        const merged = moveTabInSplitTree(root, 'sc-1', MAIN_SESSION_PANE_ID, 'center', { createId });
        expect(merged.moved).toBe(true);
        root = merged.root;
        expect(root.type).toBe('leaf');
        expect(listLeaves(root)[0].tabIds).toEqual([MAIN_SESSION_TAB_ID, 'sc-1']);

        // Dragging sc-1 OUT of Main pane onto Main pane's TOP edge splits vertically with sc-1 on top!
        const toTop = moveTabInSplitTree(root, 'sc-1', MAIN_SESSION_PANE_ID, 'top', { createId });
        expect(toTop.moved).toBe(true);
        root = toTop.root;
        expect(root.type).toBe('split');
        if (root.type !== 'split') throw new Error('expected split');
        expect(root.direction).toBe('vertical');
        expect(root.first.type === 'leaf' && root.first.tabIds).toEqual(['sc-1']);
        expect(root.second.type === 'leaf' && root.second.tabIds).toEqual([MAIN_SESSION_TAB_ID]);

        // Closing sc-1 collapses back to sole Main pane; Main itself can NEVER be removed
        root = removeTabFromSplitTree(root, 'sc-1');
        expect(root.type).toBe('leaf');
        root = removeTabFromSplitTree(root, MAIN_SESSION_TAB_ID);
        expect(findPaneByTabId(root, MAIN_SESSION_TAB_ID)).not.toBeNull();
    });

    it('normalizes persisted trees safely, enforces max leaves, and promotes draft tab IDs in place', () => {
        const createId = makeIdGen();
        let root: SplitPaneNode = createInitialSplitTree();
        const opened = openTabInSplitTree(root, 'draft-1', { createId });
        root = opened.root;

        // Promoting draft-1 -> session-1 preserves its exact leaf & position
        root = replaceTabIdInSplitTree(root, 'draft-1', 'session-1');
        expect(findPaneByTabId(root, 'session-1')?.id).toBe(opened.paneId);
        expect(findPaneByTabId(root, 'draft-1')).toBeNull();

        // Normalization strips stale IDs, keeps Main, and places newly hydrated side tabs
        const normalized = normalizeSplitTree(root, ['session-1', 'session-2'], { createId });
        expect(findPaneByTabId(normalized, MAIN_SESSION_TAB_ID)).not.toBeNull();
        expect(findPaneByTabId(normalized, 'session-1')).not.toBeNull();
        expect(findPaneByTabId(normalized, 'session-2')).not.toBeNull();

        // Enforces SPLIT_MAX_LEAVES cap without losing tabs
        let capped: SplitPaneNode = createInitialSplitTree();
        for (let i = 1; i <= SPLIT_MAX_LEAVES + 3; i += 1) {
            const targetId: string = listLeaves(capped)[0].id;
            capped = splitPaneWithNewTab(capped, targetId, i % 2 === 0 ? 'horizontal' : 'vertical', `t-${i}`, { createId }).root;
        }
        expect(listLeaves(capped).length).toBeLessThanOrEqual(SPLIT_MAX_LEAVES);
    });

    it('detects all 5 drop zones cleanly from pointer coordinates', () => {
        const rect = { left: 100, top: 200, width: 400, height: 400 };
        expect(detectSplitDropZone(300, 220, rect)).toBe('top');
        expect(detectSplitDropZone(300, 580, rect)).toBe('bottom');
        expect(detectSplitDropZone(120, 400, rect)).toBe('left');
        expect(detectSplitDropZone(480, 400, rect)).toBe('right');
        expect(detectSplitDropZone(300, 400, rect)).toBe('center');
        expect(detectSplitDropZone(120, 400, rect, false)).toBe('center');
    });

    it('clamps nested horizontal/vertical subtrees against recursive subtree minima and falls back proportionally when impossible (V3R1-P2-5)', () => {
        // 3 horizontal leaves with a nested pair on the narrow (ratio=0.18) side at 1000px:
        // subtree min for the pair is 220 + 10 + 220 = 450px, so ALL three leaves stay >= 220px!
        const threeHoriz: SplitPaneNode = {
            type: 'split',
            id: 's-outer',
            direction: 'horizontal',
            ratio: 0.18,
            first: {
                type: 'split',
                id: 's-inner',
                direction: 'horizontal',
                ratio: 0.5,
                first: { type: 'leaf', id: 'p-1', tabIds: [MAIN_SESSION_TAB_ID], activeTabId: MAIN_SESSION_TAB_ID },
                second: { type: 'leaf', id: 'p-2', tabIds: ['sc-1'], activeTabId: 'sc-1' },
            },
            second: { type: 'leaf', id: 'p-3', tabIds: ['sc-2'], activeTabId: 'sc-2' },
        };
        const layout = computeSplitLayout(threeHoriz, 1000, 700, { gap: 10 });
        expect(layout.leaves).toHaveLength(3);
        for (const leaf of layout.leaves) {
            expect(leaf.width).toBeGreaterThanOrEqual(SPLIT_MIN_PANE_WIDTH);
        }
        const totalAllocated = layout.leaves.reduce((sum, l) => sum + l.width, 0) + layout.dividers.length * 10;
        expect(totalAllocated).toBe(1000);

        // Impossible fit (stage narrower than sum of minima) falls back proportionally without negative widths or overflow
        const tight = computeSplitLayout(threeHoriz, 480, 300, { gap: 10 });
        for (const leaf of tight.leaves) {
            expect(leaf.width).toBeGreaterThan(0);
            expect(leaf.x + leaf.width).toBeLessThanOrEqual(480);
        }
        const tightSum = tight.leaves.reduce((sum, l) => sum + l.width, 0) + tight.dividers.length * 10;
        expect(tightSum).toBe(480);

        // Same recursive subtree minima check on vertical axis
        const threeVert: SplitPaneNode = {
            type: 'split',
            id: 'sv-outer',
            direction: 'vertical',
            ratio: 0.18,
            first: {
                type: 'split',
                id: 'sv-inner',
                direction: 'vertical',
                ratio: 0.5,
                first: { type: 'leaf', id: 'pv-1', tabIds: [MAIN_SESSION_TAB_ID], activeTabId: MAIN_SESSION_TAB_ID },
                second: { type: 'leaf', id: 'pv-2', tabIds: ['sc-1'], activeTabId: 'sc-1' },
            },
            second: { type: 'leaf', id: 'pv-3', tabIds: ['sc-2'], activeTabId: 'sc-2' },
        };
        const vLayout = computeSplitLayout(threeVert, 900, 800, { gap: 10 });
        for (const leaf of vLayout.leaves) {
            expect(leaf.height).toBeGreaterThanOrEqual(SPLIT_MIN_PANE_HEIGHT);
        }
    });

    it('shares resolveEffectiveDropZone between preview and commit at SPLIT_MAX_LEAVES (V3R1-P2-11)', () => {
        const createId = makeIdGen();
        let root: SplitPaneNode = createInitialSplitTree();
        for (let i = 1; i < SPLIT_MAX_LEAVES; i += 1) {
            const firstLeafId: string = listLeaves(root)[0].id;
            root = splitPaneWithNewTab(root, firstLeafId, 'horizontal', `sc-${i}`, { createId }).root;
        }
        expect(listLeaves(root)).toHaveLength(SPLIT_MAX_LEAVES);

        // Add a second tab to the first leaf so it becomes a multi-tab leaf
        const leavesBefore = listLeaves(root);
        const multiPane = leavesBefore[0];
        const targetPane = leavesBefore[1];
        const solePane = leavesBefore[2];
        root = openTabInSplitTree(root, 'sc-extra', { targetPaneId: multiPane.id, createId }).root;

        // Multi-tab leaf -> edge of another pane at SPLIT_MAX_LEAVES degrades to 'center' merge
        expect(resolveEffectiveDropZone(root, 'sc-extra', targetPane.id, 'bottom')).toBe('center');
        const multiMove = moveTabInSplitTree(root, 'sc-extra', targetPane.id, 'bottom', { createId });
        expect(multiMove.moved).toBe(true);
        expect(listLeaves(multiMove.root)).toHaveLength(SPLIT_MAX_LEAVES);
        expect(findPaneByTabId(multiMove.root, 'sc-extra')?.id).toBe(targetPane.id);

        // Multi-tab leaf -> own edge at SPLIT_MAX_LEAVES is blocked (returns null, no-op)
        expect(resolveEffectiveDropZone(root, 'sc-extra', multiPane.id, 'right')).toBeNull();
        expect(moveTabInSplitTree(root, 'sc-extra', multiPane.id, 'right', { createId }).moved).toBe(false);

        // Sole-tab leaf -> edge of another pane at SPLIT_MAX_LEAVES is a net-0 relocation and keeps its edge split!
        const soleTabId = solePane.tabIds[0];
        expect(resolveEffectiveDropZone(root, soleTabId, targetPane.id, 'bottom')).toBe('bottom');
        const soleMove = moveTabInSplitTree(root, soleTabId, targetPane.id, 'bottom', { createId });
        expect(soleMove.moved).toBe(true);
        expect(listLeaves(soleMove.root)).toHaveLength(SPLIT_MAX_LEAVES);
    });

    it('relaxes vertical minima to hard usable floors at 440px so 3 stacked panes remain visibly resizable, and disables resizing when genuinely zero-slack (V3R2-P2-9)', () => {
        const makeThreeVert = (ratio: number): SplitPaneNode => ({
            type: 'split',
            id: 'sv-outer',
            direction: 'vertical',
            ratio,
            first: { type: 'leaf', id: 'pv-1', tabIds: [MAIN_SESSION_TAB_ID], activeTabId: MAIN_SESSION_TAB_ID },
            second: {
                type: 'split',
                id: 'sv-inner',
                direction: 'vertical',
                ratio: 0.5,
                first: { type: 'leaf', id: 'pv-2', tabIds: ['sc-1'], activeTabId: 'sc-1' },
                second: { type: 'leaf', id: 'pv-3', tabIds: ['sc-2'], activeTabId: 'sc-2' },
            },
        });

        const low = computeSplitLayout(makeThreeVert(0.18), 800, 440, { gap: 10 });
        const high = computeSplitLayout(makeThreeVert(0.82), 800, 440, { gap: 10 });
        const lowFirst = low.leaves.find(l => l.pane.id === 'pv-1')!;
        const highFirst = high.leaves.find(l => l.pane.id === 'pv-1')!;
        expect(highFirst.height).toBeGreaterThan(lowFirst.height);
        expect(lowFirst.height).toBeGreaterThanOrEqual(88);
        expect(low.dividers.find(d => d.splitId === 'sv-outer')!.resizable).toBe(true);

        // Extreme tiny 200px height with 3 vertical panes cannot satisfy even hard floors -> proportional & non-resizable
        const extreme = computeSplitLayout(makeThreeVert(0.5), 800, 200, { gap: 10 });
        expect(extreme.dividers.find(d => d.splitId === 'sv-outer')!.resizable).toBe(false);
        for (const leaf of extreme.leaves) {
            expect(leaf.height).toBeGreaterThan(0);
        }
    });

    it('places 1->2->3->4->5 tabs into a symmetric 2x2 right-side grid on wide screens and respects medium/narrow viewport caps', () => {
        expect(computeComfortableRightLeafCap(1200, 900)).toBe(4);
        expect(computeComfortableRightLeafCap(900, 900)).toBe(2);
        expect(computeComfortableRightLeafCap(700, 900)).toBe(1);
        expect(computeComfortableRightLeafCap(1400, 420)).toBe(1);

        const createId = makeIdGen();
        let root: SplitPaneNode = createInitialSplitTree();

        const r1 = placeTabInBalancedRightGrid(root, 'sc-delegated-1', { createId, stageWidth: 1200, stageHeight: 900 });
        expect(r1.didSplit).toBe(true);
        root = r1.root;
        expect(listLeaves(root)).toHaveLength(2);

        const r2 = placeTabInBalancedRightGrid(root, 'sc-delegated-2', { createId, stageWidth: 1200, stageHeight: 900 });
        expect(r2.didSplit).toBe(true);
        root = r2.root;
        expect(listLeaves(root)).toHaveLength(3);

        const r3 = placeTabInBalancedRightGrid(root, 'sc-delegated-3', { createId, stageWidth: 1200, stageHeight: 900 });
        expect(r3.didSplit).toBe(true);
        root = r3.root;
        expect(listLeaves(root)).toHaveLength(4);

        const r4 = placeTabInBalancedRightGrid(root, 'sc-delegated-4', { createId, stageWidth: 1200, stageHeight: 900 });
        expect(r4.didSplit).toBe(true);
        root = r4.root;
        expect(listLeaves(root)).toHaveLength(5);

        // Verify symmetric 2x2 right-side geometry beside Main in reading order (top: 1 | 2, bottom: 3 | 4)
        const wideLayout = computeSplitLayout(root, 1200, 900, { gap: 10 });
        const rightLeaves = wideLayout.leaves.filter(l => !l.pane.tabIds.includes(MAIN_SESSION_TAB_ID));
        expect(rightLeaves).toHaveLength(4);
        const xs = Array.from(new Set(rightLeaves.map(l => l.x))).sort((a, b) => a - b);
        const ys = Array.from(new Set(rightLeaves.map(l => l.y))).sort((a, b) => a - b);
        expect(xs).toHaveLength(2);
        expect(ys).toHaveLength(2);
        const byPos = [...rightLeaves].sort((a, b) => (a.y - b.y) || (a.x - b.x));
        expect(byPos.map(l => l.pane.activeTabId)).toEqual([
            'sc-delegated-1',
            'sc-delegated-2',
            'sc-delegated-3',
            'sc-delegated-4',
        ]);
        for (const leaf of rightLeaves) {
            expect(leaf.width).toBeGreaterThanOrEqual(360);
        }

        // 5th tab appends cleanly into an existing right leaf without exceeding 4 right leaves
        const r5 = placeTabInBalancedRightGrid(root, 'sc-delegated-5', { createId, stageWidth: 1200, stageHeight: 900 });
        expect(r5.didSplit).toBe(false);
        root = r5.root;
        expect(listLeaves(root)).toHaveLength(5);
        expect(findPaneByTabId(root, 'sc-delegated-5')?.tabIds).toContain('sc-delegated-5');

        // Re-opening an already-present tab activates without duplicating or splitting
        const reopen = placeTabInBalancedRightGrid(root, 'sc-delegated-2', { createId, stageWidth: 1200, stageHeight: 900 });
        expect(reopen.didSplit).toBe(false);
        expect(reopen.paneId).toBe(r2.paneId);
        expect(listLeaves(reopen.root)).toHaveLength(5);

        // Medium 900x900 stage caps at 2 stacked right panes; 3rd attaches as a tab
        let medRoot: SplitPaneNode = createInitialSplitTree();
        const m1 = placeTabInBalancedRightGrid(medRoot, 'sc-subagent-1', { createId, stageWidth: 900, stageHeight: 900 });
        medRoot = m1.root;
        const m2 = placeTabInBalancedRightGrid(medRoot, 'sc-subagent-2', { createId, stageWidth: 900, stageHeight: 900 });
        expect(m2.didSplit).toBe(true);
        medRoot = m2.root;
        const m3 = placeTabInBalancedRightGrid(medRoot, 'sc-subagent-3', { createId, stageWidth: 900, stageHeight: 900 });
        expect(m3.didSplit).toBe(false);
        medRoot = m3.root;
        expect(listLeaves(medRoot)).toHaveLength(3);
    });

    it('supports higher maxLeaves for horizontal strip mode and reorders side panes without mutating pane IDs', () => {
        const createId = makeIdGen();
        let root: SplitPaneNode = createInitialSplitTree();
        let lastId = MAIN_SESSION_PANE_ID;
        for (let i = 1; i <= 9; i += 1) {
            const split = splitPaneWithNewTab(root, lastId, 'horizontal', `sc-${i}`, {
                createId,
                maxLeaves: SPLIT_STRIP_MAX_LEAVES,
            });
            root = split.root;
            lastId = split.paneId;
        }
        expect(listLeaves(root)).toHaveLength(10);

        const leavesBefore = listLeaves(root);
        const p2 = leavesBefore[1].id;
        const p3 = leavesBefore[2].id;
        const movedRight = reorderLeafInSplitTree(root, p2, 1, { keepMainFixed: true });
        expect(movedRight.moved).toBe(true);
        const leavesAfter = listLeaves(movedRight.root);
        expect(leavesAfter[0].id).toBe(MAIN_SESSION_PANE_ID);
        expect(leavesAfter[1].id).toBe(p3);
        expect(leavesAfter[2].id).toBe(p2);

        // First side pane cannot swap into pinned Main slot when keepMainFixed is true
        const blockedLeft = reorderLeafInSplitTree(movedRight.root, p3, -1, { keepMainFixed: true });
        expect(blockedLeft.moved).toBe(false);
    });
});
