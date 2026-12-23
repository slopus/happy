import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Session } from '@/sync/storageTypes';

const accountState = vi.hoisted(() => ({
    key: 'acct-a' as string | null,
    persisted: new Map<string, any[]>(),
    persistedLayouts: new Map<string, any>(),
}));

vi.mock('@/auth/accountRuntime', () => ({
    getActiveAccountKey: () => accountState.key,
}));
vi.mock('./sideChatDraftPersistence', () => ({
    loadPersistedSideChatDrafts: (parentRootId: string) => accountState.persisted.get(`${accountState.key}:${parentRootId}`) ?? [],
    savePersistedSideChatDrafts: (parentRootId: string, drafts: any[]) => {
        const key = `${accountState.key}:${parentRootId}`;
        if (drafts.length === 0) accountState.persisted.delete(key);
        else accountState.persisted.set(key, JSON.parse(JSON.stringify(drafts)));
    },
    loadPersistedSideChatLayout: (parentRootId: string) => accountState.persistedLayouts.get(`${accountState.key}:${parentRootId}`) ?? null,
    savePersistedSideChatLayout: (parentRootId: string, layout: any) => {
        const key = `${accountState.key}:${parentRootId}`;
        if (!layout) accountState.persistedLayouts.delete(key);
        else accountState.persistedLayouts.set(key, JSON.parse(JSON.stringify(layout)));
    },
}));

import { useSideChatWorkspaceStore } from './useSideChatWorkspaceStore';
import { findPaneByTabId, listLeaves, MAIN_SESSION_PANE_ID, MAIN_SESSION_TAB_ID } from './splitPaneTree';
import { parsePersistedSideChatLayoutSnapshot } from './sideChatDraftPersistence.shared';

function makeSideSession(id: string, parentSessionId: string, promotedAt?: number): Session {
    return {
        id,
        seq: 1,
        createdAt: 1000,
        updatedAt: 1000,
        active: true,
        activeAt: 1000,
        metadata: {
            path: '/repo',
            host: 'mac',
            flavor: 'codex',
            summary: { text: `Side ${id}`, updatedAt: 1000 },
            sideChat: {
                version: 1,
                parentSessionId,
                ...(promotedAt !== undefined ? { promotedAt } : {}),
            },
        },
        metadataVersion: 1,
        agentState: null,
        agentStateVersion: 1,
        thinking: false,
        thinkingAt: 0,
        presence: 'online',
    };
}

describe('useSideChatWorkspaceStore', () => {
    beforeEach(() => {
        accountState.key = 'acct-a';
        accountState.persisted.clear();
        accountState.persistedLayouts.clear();
        useSideChatWorkspaceStore.getState().resetForTest();
    });

    it('starts with launcher, creates lazy draft, promotes draft in-place, and closes cleanly', () => {
        const store = useSideChatWorkspaceStore.getState();
        store.syncPersistedSideChats('parent-1', [], '打开面板');
        expect(useSideChatWorkspaceStore.getState().workspaces['parent-1'].tabs).toHaveLength(1);
        expect(useSideChatWorkspaceStore.getState().workspaces['parent-1'].tabs[0].kind).toBe('launcher');

        const draft = store.openNewDraft('parent-1', {
            agent: 'antigravity',
            modelMode: 'gemini-4-neon',
            title: '侧聊',
        });
        expect(draft.kind).toBe('sidechat-draft');
        expect(useSideChatWorkspaceStore.getState().workspaces['parent-1'].activeTabId).toBe(draft.id);

        store.promoteDraftToSession('parent-1', draft.id, 'session-side-1', '解释双重编码', 'codex');
        const ws = useSideChatWorkspaceStore.getState().workspaces['parent-1'];
        expect(ws.tabs).toHaveLength(1);
        expect(ws.tabs[0]).toMatchObject({
            kind: 'sidechat-session',
            sessionId: 'session-side-1',
            title: '解释双重编码',
            agent: 'codex',
        });
        expect(ws.activeTabId).toBe(ws.tabs[0].id);

        const closed = store.closeTab('parent-1', ws.tabs[0].id, '打开面板');
        expect(closed.closedSessionId).toBe('session-side-1');
        expect(useSideChatWorkspaceStore.getState().workspaces['parent-1'].tabs[0].kind).toBe('launcher');
    });

    it('hydrates unpromoted persisted side chats once and respects user closing them', () => {
        const store = useSideChatWorkspaceStore.getState();
        const unpromoted = makeSideSession('s-unpromoted', 'parent-1');
        const promoted = makeSideSession('s-promoted', 'parent-1', 2000);

        store.syncPersistedSideChats('parent-1', [unpromoted, promoted], '打开面板');
        const tabs = useSideChatWorkspaceStore.getState().workspaces['parent-1'].tabs;
        expect(tabs.map(tab => tab.kind === 'sidechat-session' ? tab.sessionId : tab.kind)).toEqual(['s-unpromoted']);

        store.closeTab('parent-1', tabs[0].id, '打开面板');
        store.syncPersistedSideChats('parent-1', [unpromoted, promoted], '打开面板');
        expect(useSideChatWorkspaceStore.getState().workspaces['parent-1'].tabs[0].kind).toBe('launcher');
    });

    it('resets workspace state across account switches', () => {
        const store = useSideChatWorkspaceStore.getState();
        store.openNewDraft('parent-1', { agent: 'codex', title: '侧聊' });
        expect(useSideChatWorkspaceStore.getState().workspaces['parent-1']).toBeDefined();

        accountState.key = 'acct-b';
        store.ensureAccount();
        expect(useSideChatWorkspaceStore.getState().workspaces['parent-1']).toBeUndefined();
    });

    it('keeps a freshly promoted side-chat tab alive until hydrated, then evicts it if later archived', () => {
        const store = useSideChatWorkspaceStore.getState();
        const draft = store.openNewDraft('parent-1', { agent: 'codex', title: '侧聊' });
        store.promoteDraftToSession('parent-1', draft.id, 's-fresh', '刚创建的侧聊', 'codex');

        // Hydration has not arrived yet -> tab must NOT be evicted
        store.syncPersistedSideChats('parent-1', [], '打开面板');
        expect(useSideChatWorkspaceStore.getState().workspaces['parent-1'].tabs[0]).toMatchObject({
            kind: 'sidechat-session',
            sessionId: 's-fresh',
        });

        // Session hydrates -> updates title and records as seen
        store.syncPersistedSideChats('parent-1', [makeSideSession('s-fresh', 'parent-1')], '打开面板');
        expect(useSideChatWorkspaceStore.getState().workspaces['parent-1'].tabs[0].title).toBe('Side s-fresh');

        // Session later archived/removed -> tab is evicted cleanly
        store.syncPersistedSideChats('parent-1', [], '打开面板');
        expect(useSideChatWorkspaceStore.getState().workspaces['parent-1'].tabs[0].kind).toBe('launcher');
    });

    it('persists durable UUID drafts across reload without reusing keys (R1-P0-3)', () => {
        const store = useSideChatWorkspaceStore.getState();
        const draft = store.openNewDraft('parent-1', { agent: 'codex', title: '侧聊' });
        store.updateDraft('parent-1', draft.id, { draftText: '未发送的草稿内容' });
        const originalDraftKey = draft.draftKey;
        const originalDraftId = draft.id;

        // Simulate reload: reset in-memory store while persistence remains
        store.resetForTest();
        store.syncPersistedSideChats('parent-1', [], '打开面板');
        const restoredTabs = useSideChatWorkspaceStore.getState().workspaces['parent-1'].tabs;
        expect(restoredTabs).toHaveLength(1);
        expect(restoredTabs[0]).toMatchObject({
            kind: 'sidechat-draft',
            id: originalDraftId,
            draftKey: originalDraftKey,
            draftText: '未发送的草稿内容',
        });

        // Creating a second draft gets a distinct UUID key, never reusing the first key
        const second = store.openNewDraft('parent-1', { agent: 'claude', title: '侧聊 2' });
        expect(second.draftKey).not.toBe(originalDraftKey);
        expect(second.id).not.toBe(originalDraftId);
    });

    it('coalesces duplicate tabs atomically on draft promotion and preserves slot & selection (R1-P1-3)', () => {
        const store = useSideChatWorkspaceStore.getState();
        const draft = store.openNewDraft('parent-1', { agent: 'codex', title: '草稿 1' });
        const other = store.openNewDraft('parent-1', { agent: 'claude', title: '草稿 2' });
        // Simulate hydration auto-opening sc-session-s-race BEFORE promoteDraftToSession runs
        store.syncPersistedSideChats('parent-1', [makeSideSession('s-race', 'parent-1')], '打开面板');
        expect(useSideChatWorkspaceStore.getState().workspaces['parent-1'].tabs.map(t => t.id)).toContain('sc-session-s-race');

        // Keep user focused on 'other' while draft promotes
        store.setActiveTab('parent-1', other.id);
        const promotedId = store.promoteDraftToSession('parent-1', draft.id, 's-race', '竞争侧聊', 'codex');
        expect(promotedId).toBe('sc-session-s-race');

        const ws = useSideChatWorkspaceStore.getState().workspaces['parent-1'];
        const matching = ws.tabs.filter(t => t.kind === 'sidechat-session' && t.sessionId === 's-race');
        expect(matching).toHaveLength(1);
        // Preserves draft's original slot (index 0) and user's active tab ('other')
        expect(ws.tabs[0].id).toBe('sc-session-s-race');
        expect(ws.activeTabId).toBe(other.id);
    });

    it('skips a materializing draft when resolving getOrCreateAnnotationTarget (R1-P1-4)', () => {
        const store = useSideChatWorkspaceStore.getState();
        const busyDraft = store.openNewDraft('parent-1', { agent: 'codex', title: '发送中草稿' });
        store.updateDraft('parent-1', busyDraft.id, { materializing: true });

        const target = store.getOrCreateAnnotationTarget('parent-1', { agent: 'codex', title: '新草稿' });
        expect(target.tabId).not.toBe(busyDraft.id);
        expect(target.targetKey).not.toBe(busyDraft.draftKey);
    });

    it('restores persisted drafts before an early getOrCreateAnnotationTarget or openNewDraft so Move never overwrites saved drafts (R2-P0-2)', () => {
        const store = useSideChatWorkspaceStore.getState();
        const saved = store.openNewDraft('parent-1', { agent: 'codex', title: '已有草稿' });
        store.updateDraft('parent-1', saved.id, { draftText: '重要未发送内容' });

        // Simulate reload: reset in-memory store, then immediately call Move (getOrCreateAnnotationTarget) BEFORE panel mount
        store.resetForTest();
        const target = store.getOrCreateAnnotationTarget('parent-1', { agent: 'claude', title: '新草稿' });
        expect(target.tabId).toBe(saved.id);
        expect(target.targetKey).toBe(saved.draftKey);
        expect(useSideChatWorkspaceStore.getState().workspaces['parent-1'].tabs).toHaveLength(1);

        // Calling openNewDraft before panel mount must ALSO merge saved draft rather than overwriting it
        store.resetForTest();
        const extra = store.openNewDraft('parent-1', { agent: 'claude', title: '第二草稿' });
        const tabs = useSideChatWorkspaceStore.getState().workspaces['parent-1'].tabs;
        expect(tabs.map(t => t.id)).toEqual([saved.id, extra.id]);
    });

    it('includes targetSessionId when getOrCreateAnnotationTarget resolves a live side-chat tab (R2-P2-1)', () => {
        const store = useSideChatWorkspaceStore.getState();
        const live = makeSideSession('side-live-7', 'parent-1');
        store.openSessionTab('parent-1', live);
        const target = store.getOrCreateAnnotationTarget('parent-1', { agent: 'codex', title: '新草稿' });
        expect(target).toMatchObject({
            tabId: 'sc-session-side-live-7',
            targetKey: 'side-live-7',
            targetSessionId: 'side-live-7',
        });
    });

    it('persists spawnOutcomeUnknown across reload and locks launch identity fields until explicit resetDraftLaunch (R3-P1-3)', () => {
        const store = useSideChatWorkspaceStore.getState();
        const draft = store.openNewDraft('parent-1', { agent: 'codex', title: '中段重载' });
        const originalLaunchId = draft.launchRequestId;
        store.updateDraft('parent-1', draft.id, { materializing: true, spawnOutcomeUnknown: true });

        // Simulate reload mid-spawn: restored draft keeps spawnOutcomeUnknown=true and refuses mutating agent
        store.resetForTest();
        store.syncPersistedSideChats('parent-1', [], '打开面板');
        const restored = useSideChatWorkspaceStore.getState().workspaces['parent-1'].tabs[0];
        expect(restored.kind).toBe('sidechat-draft');
        if (restored.kind !== 'sidechat-draft') throw new Error('expected draft');
        expect(restored.spawnOutcomeUnknown).toBe(true);
        expect(restored.launchRequestId).toBe(originalLaunchId);

        // Attempting to change agent while launch is locked must be ignored (no config mismatch trap)
        store.updateDraft('parent-1', restored.id, { agent: 'claude' });
        const stillLocked = useSideChatWorkspaceStore.getState().workspaces['parent-1'].tabs[0];
        expect(stillLocked.kind === 'sidechat-draft' && stillLocked.agent).toBe('codex');

        // Explicit resetDraftLaunch generates a fresh launchRequestId and unlocks agent changes
        store.resetDraftLaunch('parent-1', restored.id);
        store.updateDraft('parent-1', restored.id, { agent: 'claude' });
        const unlocked = useSideChatWorkspaceStore.getState().workspaces['parent-1'].tabs[0];
        expect(unlocked.kind === 'sidechat-draft' && unlocked.agent === 'claude' && unlocked.launchRequestId !== originalLaunchId).toBe(true);
    });

    it('restores vertical split ratio, live side chats, promoted tabs, and utility tabs after reload (V3R1-P1-1)', () => {
        const store = useSideChatWorkspaceStore.getState();
        const live = makeSideSession('side-live-1', 'parent-1');
        const promoted = makeSideSession('side-promoted-2', 'parent-1', 5000);
        store.syncPersistedSideChats('parent-1', [live, promoted], '打开面板');
        store.openSessionTab('parent-1', promoted);
        store.openFilesTab('parent-1', '文件', 'changes');

        // Move live side chat below Main (vertical split) and resize to 0.70
        store.moveTabToPane('parent-1', 'sc-session-side-live-1', MAIN_SESSION_PANE_ID, 'bottom');
        const layoutBefore = useSideChatWorkspaceStore.getState().workspaces['parent-1'].layout;
        expect(layoutBefore.type).toBe('split');
        if (layoutBefore.type !== 'split') throw new Error('expected split');
        const verticalSplit = layoutBefore.direction === 'vertical'
            ? layoutBefore
            : layoutBefore.first.type === 'split' && layoutBefore.first.direction === 'vertical'
                ? layoutBefore.first
                : layoutBefore.second.type === 'split' && layoutBefore.second.direction === 'vertical'
                    ? layoutBefore.second
                    : null;
        expect(verticalSplit).not.toBeNull();
        store.resizeSplit('parent-1', verticalSplit!.id, 0.70, true);

        // Simulate reload: reset in-memory store, receive an early empty sync before live sessions arrive, then hydrate live sessions
        store.resetForTest();
        store.syncPersistedSideChats('parent-1', [], '打开面板');
        store.syncPersistedSideChats('parent-1', [live, promoted], '打开面板');

        const restoredWs = useSideChatWorkspaceStore.getState().workspaces['parent-1'];
        expect(restoredWs.tabs.some(t => t.kind === 'files' && t.mode === 'changes')).toBe(true);
        expect(restoredWs.tabs.some(t => t.id === 'sc-session-side-live-1')).toBe(true);
        expect(restoredWs.tabs.some(t => t.id === 'sc-session-side-promoted-2')).toBe(true);
        expect(restoredWs.pendingPersistedLayout).toBeNull();

        // Find the restored vertical branch and verify its exact 0.70 ratio survived reload!
        const findVertical = (node: any): any => {
            if (node.type === 'leaf') return null;
            if (node.direction === 'vertical') return node;
            return findVertical(node.first) ?? findVertical(node.second);
        };
        const restoredVertical = findVertical(restoredWs.layout);
        expect(restoredVertical).not.toBeNull();
        expect(restoredVertical.ratio).toBeCloseTo(0.70, 2);
    });

    it('routes implicit annotation transfer to surviving leaf successor after closing middle tab B from A/B/C (V3R1-P1-2)', () => {
        const store = useSideChatWorkspaceStore.getState();
        const a = store.openNewDraft('parent-1', { agent: 'claude', title: 'Draft A' });
        const b = store.openNewDraft('parent-1', { agent: 'codex', title: 'Draft B' });
        const c = store.openNewDraft('parent-1', { agent: 'claude', title: 'Draft C' });
        store.setActiveTab('parent-1', b.id);
        store.closeTab('parent-1', b.id, '打开面板');

        const ws = useSideChatWorkspaceStore.getState().workspaces['parent-1'];
        const leaf = findPaneByTabId(ws.layout, c.id)!;
        expect(leaf.activeTabId).toBe(c.id);
        expect(ws.activeTabId).toBe(c.id);
        expect(ws.activeTabId).not.toBe(a.id);

        const target = store.getOrCreateAnnotationTarget('parent-1', { agent: 'claude', title: 'New' });
        expect(target.tabId).toBe(c.id);
        expect(target.targetKey).toBe(c.draftKey);
    });

    it('reveals hidden panes on explicit nav, clears stale maximize on sole-tab close, persists tab selection, and focuses side pane initially (V3R1-P2-1/2/3/6/7)', () => {
        const store = useSideChatWorkspaceStore.getState();
        store.syncPersistedSideChats('parent-1', [], '打开面板');
        // V3R1-P2-7: initial launch focuses the side launcher pane, not Main
        const initWs = useSideChatWorkspaceStore.getState().workspaces['parent-1'];
        expect(initWs.focusedPaneId).not.toBe(MAIN_SESSION_PANE_ID);

        const d1 = store.openNewDraft('parent-1', { agent: 'claude', title: 'Draft 1' });
        const d2 = store.openNewDraft('parent-1', { agent: 'codex', title: 'Draft 2' });
        // Select older tab d1 and verify reload preserves d1 as active (V3R1-P2-6)
        store.setActiveTab('parent-1', d1.id);
        store.resetForTest();
        store.syncPersistedSideChats('parent-1', [], '打开面板');
        const afterReload = useSideChatWorkspaceStore.getState().workspaces['parent-1'];
        const reloadedLeaf = findPaneByTabId(afterReload.layout, d1.id)!;
        expect(reloadedLeaf.activeTabId).toBe(d1.id);

        // Maximize Main, then explicitly navigate to d2 -> must unmaximize to reveal d2 (V3R1-P2-2)
        store.setMaximizedPane('parent-1', MAIN_SESSION_PANE_ID);
        expect(useSideChatWorkspaceStore.getState().workspaces['parent-1'].maximizedPaneId).toBe(MAIN_SESSION_PANE_ID);
        store.setActiveTab('parent-1', d2.id);
        expect(useSideChatWorkspaceStore.getState().workspaces['parent-1'].maximizedPaneId).toBeNull();
        expect(useSideChatWorkspaceStore.getState().workspaces['parent-1'].maximized).toBe(false);

        // Split d2 into its own leaf, maximize that leaf, then call revealMainPane -> unmaximizes and reveals Main (V3R1-P2-1)
        store.moveTabToPane('parent-1', d2.id, MAIN_SESSION_PANE_ID, 'bottom');
        const d2Pane = findPaneByTabId(useSideChatWorkspaceStore.getState().workspaces['parent-1'].layout, d2.id)!;
        store.setMaximizedPane('parent-1', d2Pane.id);
        store.revealMainPane('parent-1');
        expect(useSideChatWorkspaceStore.getState().workspaces['parent-1'].maximizedPaneId).toBeNull();
        expect(useSideChatWorkspaceStore.getState().workspaces['parent-1'].focusedPaneId).toBe(MAIN_SESSION_PANE_ID);

        // Maximize d2's sole-tab leaf, then close d2 -> must clear maximized & repair focusedPaneId (V3R1-P2-3)
        store.setMaximizedPane('parent-1', d2Pane.id);
        store.closeTab('parent-1', d2.id, '打开面板');
        const afterClose = useSideChatWorkspaceStore.getState().workspaces['parent-1'];
        expect(afterClose.maximized).toBe(false);
        expect(afterClose.maximizedPaneId).toBeNull();
        expect(listLeaves(afterClose.layout).some(leaf => leaf.id === afterClose.focusedPaneId)).toBe(true);
        expect(findPaneByTabId(afterClose.layout, MAIN_SESSION_TAB_ID)).not.toBeNull();
    });

    it('merges a closing pane with its drafts and late sessions while preserving the visible neighbor across reload', () => {
        const store = useSideChatWorkspaceStore.getState();
        const id = 'parent-1';
        const workspace = () => useSideChatWorkspaceStore.getState().workspaces[id];
        const a = makeSideSession('a', id, 1000);
        const b = makeSideSession('b', id, 2000);
        store.syncPersistedSideChats(id, [a, b], '打开面板');
        store.openSessionTab(id, a);
        store.openSessionTab(id, b);
        store.moveTabToPane(id, 'sc-session-b', MAIN_SESSION_PANE_ID, 'bottom');
        const paneB = findPaneByTabId(workspace().layout, 'sc-session-b')!.id;
        const paneA = findPaneByTabId(workspace().layout, 'sc-session-a')!.id;
        const draft = store.openNewDraft(id, { agent: 'claude', title: 'Draft' }, paneB);
        store.updateDraft(id, draft.id, { draftText: 'unsent' });
        store.resetForTest();
        store.syncPersistedSideChats(id, [a], '打开面板');
        expect(workspace().pendingPersistedLayout).not.toBeNull();
        store.closeSidePane(id, MAIN_SESSION_PANE_ID);
        expect(listLeaves(workspace().layout)).toHaveLength(3);
        store.setMaximizedPane(id, paneB);
        store.closeSidePane(id, paneB);
        expect(workspace()).toMatchObject({ focusedPaneId: paneA, maximizedPaneId: null, activeTabId: 'sc-session-a' });
        expect(listLeaves(workspace().layout)).toHaveLength(2);
        store.resetForTest();
        store.syncPersistedSideChats(id, [a, b], '打开面板');
        expect(findPaneByTabId(workspace().layout, 'sc-session-b')).toMatchObject({ id: paneA, activeTabId: 'sc-session-a' });
        expect(findPaneByTabId(workspace().layout, draft.id)?.id).toBe(paneA);
        expect(workspace().tabs.find(t => t.id === draft.id)).toMatchObject({ draftText: 'unsent' });
        expect(workspace().dismissedSessionIds).toEqual([]);
    });

    it('preserves unresolved saved promoted tabs across successive hydration batches, restores focus+maximize, persists closed dismissals, clears maximize on self edge-split, prefers visible leaf over hidden tab, and migrates v1 raw utility trees (V3R2-P1-1/2, V3R2-P2-2/3/4/11)', () => {
        const store = useSideChatWorkspaceStore.getState();

        // 1. V3R2-P1-1 + V3R2-P2-4: Saved promoted A + B hydrated in TWO successive batches + persisted focus & maximize on B!
        const promotedA = makeSideSession('prom-a', 'parent-1', 1000);
        const promotedB = makeSideSession('prom-b', 'parent-1', 2000);
        store.syncPersistedSideChats('parent-1', [promotedA, promotedB], '打开面板');
        store.openSessionTab('parent-1', promotedA);
        store.openSessionTab('parent-1', promotedB);
        store.moveTabToPane('parent-1', 'sc-session-prom-b', MAIN_SESSION_PANE_ID, 'bottom');
        const paneBId = findPaneByTabId(useSideChatWorkspaceStore.getState().workspaces['parent-1'].layout, 'sc-session-prom-b')!.id;
        store.focusPane('parent-1', paneBId);
        store.setMaximizedPane('parent-1', paneBId);

        store.resetForTest();
        // Batch 1 arrives with ONLY promotedA (promotedB not hydrated yet)
        store.syncPersistedSideChats('parent-1', [promotedA], '打开面板');
        expect(useSideChatWorkspaceStore.getState().workspaces['parent-1'].pendingPersistedLayout).not.toBeNull();
        // Batch 2 arrives with BOTH promotedA + promotedB -> B must NOT vanish, and focus + maximize on B must restore!
        store.syncPersistedSideChats('parent-1', [promotedA, promotedB], '打开面板');
        const restored = useSideChatWorkspaceStore.getState().workspaces['parent-1'];
        expect(restored.tabs.some(t => t.id === 'sc-session-prom-a')).toBe(true);
        expect(restored.tabs.some(t => t.id === 'sc-session-prom-b')).toBe(true);
        expect(restored.focusedPaneId).toBe(paneBId);
        expect(restored.maximizedPaneId).toBe(paneBId);
        expect(restored.maximized).toBe(true);
        expect(restored.pendingPersistedLayout).toBeNull();

        // 2. V3R2-P2-2: Self edge-split of a maximized multi-tab pane clears maximize to reveal destination
        const extraDraft = store.openNewDraft('parent-1', { agent: 'claude', title: 'Multi' }, paneBId);
        store.setMaximizedPane('parent-1', paneBId);
        store.moveTabToPane('parent-1', extraDraft.id, paneBId, 'right');
        const afterSelfSplit = useSideChatWorkspaceStore.getState().workspaces['parent-1'];
        expect(afterSelfSplit.maximized).toBe(false);
        expect(afterSelfSplit.maximizedPaneId).toBeNull();

        // 3. V3R2-P1-2: Leaf [A, C, Main] + leaf 2 with visible B -> close C so Main becomes active in leaf 1 ->
        //    getOrCreateAnnotationTarget MUST prefer visible B instead of hidden A!
        store.resetForTest();
        accountState.persisted.clear();
        accountState.persistedLayouts.clear();
        const a = store.openNewDraft('parent-2', { agent: 'claude', title: 'Draft A' });
        const b = store.openNewDraft('parent-2', { agent: 'codex', title: 'Draft B' });
        const c = store.openNewDraft('parent-2', { agent: 'claude', title: 'Draft C' });
        store.moveTabToPane('parent-2', a.id, MAIN_SESSION_PANE_ID, 'center');
        store.moveTabToPane('parent-2', c.id, MAIN_SESSION_PANE_ID, 'center');
        // Leaf 1 now has [Main, A, C] with C active; Leaf 2 has [B] visible!
        // Reorder so Main is directly before C or simply put [A, C, Main]:
        store.moveTabToPane('parent-2', MAIN_SESSION_TAB_ID, MAIN_SESSION_PANE_ID, 'center', 2);
        store.setPaneActiveTab('parent-2', MAIN_SESSION_PANE_ID, c.id);
        store.closeTab('parent-2', c.id, '打开面板');
        const leaf1AfterClose = findPaneByTabId(useSideChatWorkspaceStore.getState().workspaces['parent-2'].layout, MAIN_SESSION_TAB_ID)!;
        expect(leaf1AfterClose.activeTabId).toBe(MAIN_SESSION_TAB_ID);
        const routedTarget = store.getOrCreateAnnotationTarget('parent-2', { agent: 'claude', title: 'Fallback' });
        expect(routedTarget.tabId).toBe(b.id);

        // 4. V3R2-P2-3: Closing an unpromoted live side chat persists dismissal across reload, while brand-new sessions still auto-open
        const unpromOld = makeSideSession('unprom-old', 'parent-3');
        const unpromNew = makeSideSession('unprom-new', 'parent-3');
        store.syncPersistedSideChats('parent-3', [unpromOld], '打开面板');
        store.closeTab('parent-3', 'sc-session-unprom-old', '打开面板');
        store.resetForTest();
        store.syncPersistedSideChats('parent-3', [unpromOld, unpromNew], '打开面板');
        const reloadedTabs = useSideChatWorkspaceStore.getState().workspaces['parent-3'].tabs;
        expect(reloadedTabs.some(t => t.id === 'sc-session-unprom-old')).toBe(false);
        expect(reloadedTabs.some(t => t.id === 'sc-session-unprom-new')).toBe(true);

        // 5. V3R2-P2-11: Legacy v1 raw SplitPaneNode with utility tab prefixes synthesizes utility descriptors on parse
        const legacyV1RawTree = {
            type: 'split',
            id: 'split-legacy',
            direction: 'horizontal',
            ratio: 0.5,
            first: { type: 'leaf', id: MAIN_SESSION_PANE_ID, tabIds: [MAIN_SESSION_TAB_ID], activeTabId: MAIN_SESSION_TAB_ID },
            second: { type: 'leaf', id: 'pane-util', tabIds: ['files-1', 'capabilities-1'], activeTabId: 'files-1' },
        };
        const migrated = parsePersistedSideChatLayoutSnapshot(legacyV1RawTree);
        expect(migrated).not.toBeNull();
        expect(migrated!.utilityTabs).toEqual([
            { id: 'files-1', kind: 'files', title: '', mode: 'allFiles' },
            { id: 'capabilities-1', kind: 'capabilities', title: '' },
        ]);
    });

    it('merges edits during partial restore, clears archived tombstones with stable fallback pane IDs, preserves saved Main focus, and blocks splits at SPLIT_MAX_LEAVES (V3R3-P1-1, V3R3-P2-1, V3R3-P2-2, V3R3-P2-8)', () => {
        const store = useSideChatWorkspaceStore.getState();

        // 1. V3R3-P1-1: Create a draft + switch tabs during partial restore (only promoted A hydrated) ->
        //    when Batch 2 arrives with promoted B, BOTH the new draft AND promoted B survive!
        const promA = makeSideSession('prom-a-r3', 'parent-r3', 1000);
        const promB = makeSideSession('prom-b-r3', 'parent-r3', 2000);
        store.syncPersistedSideChats('parent-r3', [promA, promB], '打开面板');
        store.openSessionTab('parent-r3', promA);
        store.openSessionTab('parent-r3', promB);
        store.moveTabToPane('parent-r3', 'sc-session-prom-b-r3', MAIN_SESSION_PANE_ID, 'bottom');

        store.resetForTest();
        // Batch 1 arrives with ONLY promA
        store.syncPersistedSideChats('parent-r3', [promA], '打开面板');
        const createdDuringRestore = store.openNewDraft('parent-r3', { agent: 'codex', title: 'Mid-restore draft' });
        store.setActiveTab('parent-r3', 'sc-session-prom-a-r3');
        expect(useSideChatWorkspaceStore.getState().workspaces['parent-r3'].pendingPersistedLayout).not.toBeNull();
        // Batch 2 arrives with promB
        store.syncPersistedSideChats('parent-r3', [promA, promB], '打开面板');
        const afterBatch2 = useSideChatWorkspaceStore.getState().workspaces['parent-r3'];
        expect(afterBatch2.tabs.some(t => t.id === 'sc-session-prom-b-r3')).toBe(true);
        expect(afterBatch2.tabs.some(t => t.id === createdDuringRestore.id)).toBe(true);
        expect(afterBatch2.pendingPersistedLayout).toBeNull();

        // 2. V3R3-P2-1: Archived saved session keeps deterministic fallback pane ID across unrelated sync notifications
        //    and clears cleanly once tombstoned via tombstonedSessionIds
        store.resetForTest();
        accountState.persisted.clear();
        accountState.persistedLayouts.clear();
        const archivedChild = makeSideSession('archived-child', 'parent-tomb', 1000);
        store.syncPersistedSideChats('parent-tomb', [archivedChild], '打开面板');
        store.openSessionTab('parent-tomb', archivedChild);
        store.resetForTest();
        store.syncPersistedSideChats('parent-tomb', [], '打开面板');
        const fallbackPane1 = listLeaves(useSideChatWorkspaceStore.getState().workspaces['parent-tomb'].layout)
            .find(l => l.id !== MAIN_SESSION_PANE_ID)!.id;
        // Unrelated sync notification while archivedChild hasn't tombstoned yet: fallback pane ID must remain identical!
        store.syncPersistedSideChats('parent-tomb', [], '打开面板');
        const fallbackPane2 = listLeaves(useSideChatWorkspaceStore.getState().workspaces['parent-tomb'].layout)
            .find(l => l.id !== MAIN_SESSION_PANE_ID)!.id;
        expect(fallbackPane2).toBe(fallbackPane1);
        expect(fallbackPane1).toMatch(/^pane-side-default/);
        // Now tombstone arrives -> pendingPersistedLayout resolves cleanly to null!
        store.syncPersistedSideChats('parent-tomb', [], '打开面板', { tombstonedSessionIds: new Set(['archived-child']) });
        expect(useSideChatWorkspaceStore.getState().workspaces['parent-tomb'].pendingPersistedLayout).toBeNull();

        // 3. V3R3-P2-2: Restoring drafts & utilities when Main was saved as focused preserves Main focus!
        store.resetForTest();
        accountState.persisted.clear();
        accountState.persistedLayouts.clear();
        store.openNewDraft('parent-focus', { agent: 'claude', title: 'Draft 1' });
        store.openFilesTab('parent-focus', '文件', 'allFiles');
        store.focusPane('parent-focus', MAIN_SESSION_PANE_ID);
        expect(useSideChatWorkspaceStore.getState().workspaces['parent-focus'].focusedPaneId).toBe(MAIN_SESSION_PANE_ID);
        store.resetForTest();
        store.syncPersistedSideChats('parent-focus', [], '打开面板');
        expect(useSideChatWorkspaceStore.getState().workspaces['parent-focus'].focusedPaneId).toBe(MAIN_SESSION_PANE_ID);

        // 4. V3R3-P2-8: Explicit splitPaneWithLauncher at SPLIT_MAX_LEAVES (6) is a strict no-op (creates no launcher)
        store.resetForTest();
        accountState.persisted.clear();
        accountState.persistedLayouts.clear();
        store.syncPersistedSideChats('parent-cap', [], '打开面板');
        for (let i = 0; i < 4; i += 1) {
            expect(store.splitPaneWithLauncher('parent-cap', MAIN_SESSION_PANE_ID, 'horizontal', '打开面板')).not.toBeNull();
        }
        expect(listLeaves(useSideChatWorkspaceStore.getState().workspaces['parent-cap'].layout)).toHaveLength(6);
        const tabsBeforeCap = useSideChatWorkspaceStore.getState().workspaces['parent-cap'].tabs.length;
        const blockedSplit = store.splitPaneWithLauncher('parent-cap', MAIN_SESSION_PANE_ID, 'vertical', '打开面板');
        expect(blockedSplit).toBeNull();
        expect(useSideChatWorkspaceStore.getState().workspaces['parent-cap'].tabs.length).toBe(tabsBeforeCap);
    });

    it('ensureDefaultSidePane opens a ready-to-type draft on fresh/launcher workspaces, preserves existing tabs, unmaximizes Main on reopen, and honors vertical forceNewSplit', () => {
        const store = useSideChatWorkspaceStore.getState();

        // 1. Fresh workspace with only blank launcher -> promotes directly to ready-to-type draft (no launcher left behind)
        store.syncPersistedSideChats('parent-oneclick', [], '打开面板');
        expect(useSideChatWorkspaceStore.getState().workspaces['parent-oneclick'].tabs[0].kind).toBe('launcher');
        const created = store.ensureDefaultSidePane('parent-oneclick', { agent: 'codex', title: '侧聊' });
        expect(created).not.toBeNull();
        const ws1 = useSideChatWorkspaceStore.getState().workspaces['parent-oneclick'];
        expect(ws1.tabs).toHaveLength(1);
        expect(ws1.tabs[0].kind).toBe('sidechat-draft');
        expect(ws1.layout.type).toBe('split');
        if (ws1.layout.type === 'split') {
            expect(ws1.layout.direction).toBe('horizontal');
        }

        // 2. Subsequent ensureDefaultSidePane preserves existing tabs without duplicating drafts
        const reopened = store.ensureDefaultSidePane('parent-oneclick', { agent: 'codex', title: '侧聊' });
        expect(reopened).toBeNull();
        expect(useSideChatWorkspaceStore.getState().workspaces['parent-oneclick'].tabs).toHaveLength(1);

        // 3. If Main was maximized before collapsing, reopening clears maximize so the side pane becomes visible
        store.setMaximizedPane('parent-oneclick', MAIN_SESSION_PANE_ID);
        expect(useSideChatWorkspaceStore.getState().workspaces['parent-oneclick'].maximizedPaneId).toBe(MAIN_SESSION_PANE_ID);
        store.ensureDefaultSidePane('parent-oneclick', { agent: 'codex', title: '侧聊' });
        expect(useSideChatWorkspaceStore.getState().workspaces['parent-oneclick'].maximizedPaneId).toBeNull();

        // 4. Vertical forceNewSplit splits Main vertically with a fresh ready-to-type draft
        const vertDraft = store.ensureDefaultSidePane('parent-oneclick', { agent: 'claude', title: '侧聊' }, { direction: 'vertical', forceNewSplit: true });
        expect(vertDraft).not.toBeNull();
        const wsVert = useSideChatWorkspaceStore.getState().workspaces['parent-oneclick'];
        expect(wsVert.tabs).toHaveLength(2);
        expect(wsVert.focusedPaneId).not.toBe(MAIN_SESSION_PANE_ID);

        // 5. Fresh workspace with vertical direction creates a 2-leaf vertical split directly
        store.syncPersistedSideChats('parent-vert-fresh', [], '打开面板');
        const directVert = store.ensureDefaultSidePane('parent-vert-fresh', { agent: 'codex', title: '侧聊' }, { direction: 'vertical' });
        expect(directVert).not.toBeNull();
        const wsFreshVert = useSideChatWorkspaceStore.getState().workspaces['parent-vert-fresh'];
        expect(wsFreshVert.layout.type).toBe('split');
        if (wsFreshVert.layout.type === 'split') {
            expect(wsFreshVert.layout.direction).toBe('vertical');
        }
    });

    it('opens delegated-task and native subagent tabs into balanced right-side panes, tiles all atomically, and restores across reload', () => {
        const store = useSideChatWorkspaceStore.getState();

        // Start with an untouched launcher -> 1st delegated task replaces launcher cleanly
        store.syncPersistedSideChats('parent-sub', [], '打开面板');
        const id1 = store.openDelegatedTaskTab(
            'parent-sub',
            { taskId: 'task-1', parentSessionId: 'parent-sub', title: 'Codex Review 1' },
            { stageWidth: 1600, stageHeight: 900 },
        );
        expect(id1).toBe('sc-delegated-task-1');
        expect(useSideChatWorkspaceStore.getState().workspaces['parent-sub'].tabs.map(t => t.id)).toEqual(['sc-delegated-task-1']);
        expect(listLeaves(useSideChatWorkspaceStore.getState().workspaces['parent-sub'].layout)).toHaveLength(2);

        // 2nd click on a different subagent automatically splits a new pane on wide stage
        const id2 = store.openSubagentTab(
            'parent-sub',
            { activityId: 'agent-2', parentSessionId: 'parent-sub', title: 'Explore Codebase', provider: 'claude' },
            { stageWidth: 1600, stageHeight: 900 },
        );
        expect(id2).toBe('sc-subagent-agent-2');
        expect(listLeaves(useSideChatWorkspaceStore.getState().workspaces['parent-sub'].layout)).toHaveLength(3);

        // Re-clicking an already-open tab updates title and focuses its pane without duplicating
        store.openDelegatedTaskTab(
            'parent-sub',
            { taskId: 'task-1', parentSessionId: 'parent-sub', title: 'Codex Review 1 (v2)' },
            { stageWidth: 1600, stageHeight: 900 },
        );
        const wsAfterReclick = useSideChatWorkspaceStore.getState().workspaces['parent-sub'];
        expect(wsAfterReclick.tabs).toHaveLength(2);
        expect(wsAfterReclick.tabs.find(t => t.id === id1)?.title).toBe('Codex Review 1 (v2)');
        expect(wsAfterReclick.activeTabId).toBe(id1);

        // Maximize Main, then tile 4 items atomically -> clears maximize and forms 1 Main + 2x2 grid (5 leaves)
        store.setMaximizedPane('parent-sub', MAIN_SESSION_PANE_ID);
        const tiled = store.tileSubagentsInStage('parent-sub', [
            { kind: 'delegated-task', taskId: 'task-1', parentSessionId: 'parent-sub', title: 'Codex Review 1 (v2)' },
            { kind: 'subagent', activityId: 'agent-2', parentSessionId: 'parent-sub', title: 'Explore Codebase', provider: 'claude' },
            { kind: 'delegated-task', taskId: 'task-3', parentSessionId: 'parent-sub', title: 'Reviewer C' },
            { kind: 'delegated-task', taskId: 'task-4', parentSessionId: 'parent-sub', title: 'Judge' },
        ], { stageWidth: 1600, stageHeight: 900 });
        expect(tiled).toHaveLength(4);
        const wsTiled = useSideChatWorkspaceStore.getState().workspaces['parent-sub'];
        expect(wsTiled.maximizedPaneId).toBeNull();
        expect(wsTiled.maximized).toBe(false);
        expect(listLeaves(wsTiled.layout)).toHaveLength(5);

        // Simulate reload: reset in-memory store, restore persisted snapshot -> all 4 subagent panes survive
        useSideChatWorkspaceStore.getState().resetForTest();
        useSideChatWorkspaceStore.getState().syncPersistedSideChats('parent-sub', [], '打开面板');
        const wsReloaded = useSideChatWorkspaceStore.getState().workspaces['parent-sub'];
        expect(wsReloaded.tabs.map(t => t.id).sort()).toEqual([
            'sc-delegated-task-1',
            'sc-delegated-task-3',
            'sc-delegated-task-4',
            'sc-subagent-agent-2',
        ]);
        expect(listLeaves(wsReloaded.layout)).toHaveLength(5);

        // P1-3: Tiling on narrow stage keeps ws.activeTabId synced with leaf.activeTabId,
        // and re-tiling after widening splits previously shared tabs out into separate panes.
        store.tileSubagentsInStage('parent-narrow-tile', [
            { kind: 'delegated-task', taskId: 'nt-1', parentSessionId: 'parent-narrow-tile', title: 'Task 1' },
            { kind: 'delegated-task', taskId: 'nt-2', parentSessionId: 'parent-narrow-tile', title: 'Task 2' },
        ], { stageWidth: 700, stageHeight: 900 });
        const wsNarrow = useSideChatWorkspaceStore.getState().workspaces['parent-narrow-tile'];
        expect(listLeaves(wsNarrow.layout)).toHaveLength(2);
        const sharedSideLeaf = listLeaves(wsNarrow.layout).find(l => !l.tabIds.includes(MAIN_SESSION_TAB_ID))!;
        expect(sharedSideLeaf.tabIds).toEqual(['sc-delegated-nt-1', 'sc-delegated-nt-2']);
        expect(wsNarrow.activeTabId).toBe('sc-delegated-nt-1');
        expect(sharedSideLeaf.activeTabId).toBe('sc-delegated-nt-1');

        store.tileSubagentsInStage('parent-narrow-tile', [
            { kind: 'delegated-task', taskId: 'nt-1', parentSessionId: 'parent-narrow-tile', title: 'Task 1' },
            { kind: 'delegated-task', taskId: 'nt-2', parentSessionId: 'parent-narrow-tile', title: 'Task 2' },
        ], { stageWidth: 1200, stageHeight: 900 });
        const wsWidened = useSideChatWorkspaceStore.getState().workspaces['parent-narrow-tile'];
        expect(listLeaves(wsWidened.layout)).toHaveLength(3);
    });

    it('discards pristine empty drafts and launcher tabs on closeSidePane while preserving real drafts, retainTabIds, and late persisted sessions', () => {
        const store = useSideChatWorkspaceStore.getState();
        const id = 'parent-clean-close';
        const workspace = () => useSideChatWorkspaceStore.getState().workspaces[id];

        const baseDraft = store.ensureDefaultSidePane(id, { agent: 'claude', title: '侧聊' })!;
        const basePaneId = findPaneByTabId(workspace().layout, baseDraft.id)!.id;

        // Open 3 extra blank columns via splitPaneWithNewDraft
        const empty1 = store.splitPaneWithNewDraft(id, basePaneId, 'horizontal', { agent: 'claude', title: '侧聊' })!;
        const paneEmpty1 = findPaneByTabId(workspace().layout, empty1.id)!.id;
        const retained = store.splitPaneWithNewDraft(id, paneEmpty1, 'horizontal', { agent: 'claude', title: '侧聊' })!;
        const paneRetained = findPaneByTabId(workspace().layout, retained.id)!.id;
        const nonEmpty = store.splitPaneWithNewDraft(id, paneRetained, 'horizontal', { agent: 'claude', title: '侧聊' })!;
        const paneNonEmpty = findPaneByTabId(workspace().layout, nonEmpty.id)!.id;
        store.updateDraft(id, nonEmpty.id, { draftText: 'important unsent text' });

        // Close blank pane -> empty draft is dropped and does not pile up in neighbor
        const r1 = store.closeSidePane(id, paneEmpty1);
        expect(r1.discardedDraftKeys).toEqual([empty1.draftKey]);
        expect(workspace().tabs.some(t => t.id === empty1.id)).toBe(false);

        // Close blank pane marked in retainTabIds (e.g. has dragged annotations/attachments) -> preserved!
        const r2 = store.closeSidePane(id, paneRetained, { retainTabIds: new Set([retained.id]) });
        expect(r2.discardedDraftKeys).toEqual([]);
        expect(workspace().tabs.some(t => t.id === retained.id)).toBe(true);

        // Close pane with typed text (which also received retained from r2) -> both preserved into basePane!
        const r3 = store.closeSidePane(id, paneNonEmpty, { retainTabIds: new Set([retained.id]) });
        expect(r3.discardedDraftKeys).toEqual([]);
        expect(workspace().tabs.map(t => t.id).sort()).toEqual([baseDraft.id, retained.id, nonEmpty.id].sort());
        expect(listLeaves(workspace().layout)).toHaveLength(2);

        // Simulate reload -> discarded empty1 does NOT resurrect from persisted drafts!
        store.resetForTest();
        store.syncPersistedSideChats(id, [], '打开面板');
        expect(workspace().tabs.some(t => t.id === empty1.id)).toBe(false);
        expect(workspace().tabs.some(t => t.id === nonEmpty.id)).toBe(true);
    });
});
