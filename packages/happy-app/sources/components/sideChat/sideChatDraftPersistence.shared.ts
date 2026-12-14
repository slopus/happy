import type { PortableForkAgent } from '@/sync/portableForkRuntime';
import { isSplitPaneNode, listLeaves, type SplitPaneNode } from './splitPaneTree';

export type PersistedUtilityTab =
    | { id: string; kind: 'launcher'; title: string }
    | { id: string; kind: 'linked'; title: string }
    | { id: string; kind: 'files'; title: string; mode: 'changes' | 'allFiles' }
    | { id: string; kind: 'capabilities'; title: string }
    | { id: string; kind: 'delegated-task'; taskId: string; parentSessionId: string; title: string }
    | { id: string; kind: 'subagent'; activityId: string; parentSessionId: string; title: string; provider?: string };

export type PersistedSideChatLayoutSnapshot = {
    version: 2;
    layout: SplitPaneNode;
    utilityTabs: PersistedUtilityTab[];
    /** Persisted focused leaf pane ID validated against restored layout (V3R2-P2-4). */
    focusedPaneId?: string | null;
    /** Persisted maximized leaf pane ID validated against restored layout (V3R2-P2-4). */
    maximizedPaneId?: string | null;
    /** Explicitly closed unpromoted live side-chat session IDs that must not auto-reopen on reload (V3R2-P2-3). */
    dismissedSessionIds?: string[];
};

export function isPersistedUtilityTab(value: unknown): value is PersistedUtilityTab {
    if (!value || typeof value !== 'object') return false;
    const t = value as Record<string, unknown>;
    if (typeof t.id !== 'string' || !t.id || typeof t.title !== 'string') return false;
    if (t.kind === 'launcher' || t.kind === 'linked' || t.kind === 'capabilities') return true;
    if (t.kind === 'files') return t.mode === 'changes' || t.mode === 'allFiles';
    if (t.kind === 'delegated-task') {
        return typeof t.taskId === 'string' && t.taskId.length > 0
            && typeof t.parentSessionId === 'string' && t.parentSessionId.length > 0;
    }
    if (t.kind === 'subagent') {
        return typeof t.activityId === 'string' && t.activityId.length > 0
            && typeof t.parentSessionId === 'string' && t.parentSessionId.length > 0
            && (t.provider === undefined || typeof t.provider === 'string');
    }
    return false;
}

/**
 * Migrate legacy v1 raw `SplitPaneNode` payloads by synthesizing descriptors for any
 * recognized utility tab prefixes so utility-only leaves survive upgrade without collapsing (V3R2-P2-11).
 */
function inferUtilityTabsFromRawLayout(layout: SplitPaneNode): PersistedUtilityTab[] {
    const inferred: PersistedUtilityTab[] = [];
    const seen = new Set<string>();
    for (const leaf of listLeaves(layout)) {
        for (const tabId of leaf.tabIds) {
            if (seen.has(tabId)) continue;
            if (tabId.startsWith('launcher-')) {
                seen.add(tabId);
                inferred.push({ id: tabId, kind: 'launcher', title: '' });
            } else if (tabId.startsWith('linked-')) {
                seen.add(tabId);
                inferred.push({ id: tabId, kind: 'linked', title: '' });
            } else if (tabId.startsWith('files-')) {
                seen.add(tabId);
                inferred.push({ id: tabId, kind: 'files', title: '', mode: 'allFiles' });
            } else if (tabId.startsWith('capabilities-')) {
                seen.add(tabId);
                inferred.push({ id: tabId, kind: 'capabilities', title: '' });
            }
        }
    }
    return inferred;
}

export function parsePersistedSideChatLayoutSnapshot(value: unknown): PersistedSideChatLayoutSnapshot | null {
    if (!value || typeof value !== 'object') return null;
    if (isSplitPaneNode(value)) {
        return { version: 2, layout: value, utilityTabs: inferUtilityTabsFromRawLayout(value) };
    }
    const candidate = value as Record<string, unknown>;
    if (candidate.version === 2 && isSplitPaneNode(candidate.layout)) {
        const utilityTabs = Array.isArray(candidate.utilityTabs)
            ? candidate.utilityTabs.filter(isPersistedUtilityTab)
            : [];
        const focusedPaneId = typeof candidate.focusedPaneId === 'string' && candidate.focusedPaneId.length > 0
            ? candidate.focusedPaneId
            : null;
        const maximizedPaneId = typeof candidate.maximizedPaneId === 'string' && candidate.maximizedPaneId.length > 0
            ? candidate.maximizedPaneId
            : null;
        const dismissedSessionIds = Array.isArray(candidate.dismissedSessionIds)
            ? Array.from(new Set(candidate.dismissedSessionIds.filter((id): id is string => typeof id === 'string' && id.length > 0)))
            : [];
        return {
            version: 2,
            layout: candidate.layout,
            utilityTabs,
            ...(focusedPaneId ? { focusedPaneId } : {}),
            ...(maximizedPaneId ? { maximizedPaneId } : {}),
            ...(dismissedSessionIds.length > 0 ? { dismissedSessionIds } : {}),
        };
    }
    return null;
}

export type SideChatSubmittedAnnotationRef = {
    id: string;
    revision: number;
};

/**
 * Computes a deterministic compact hex digest + length fingerprint for submitted
 * first-turn text so durable receipts never retain full raw prompt text on disk (V2R3-P2-7).
 */
export function hashSideChatSubmittedText(text: string): string {
    let h1 = 0x811c9dc5;
    let h2 = 0x9e3779b9;
    for (let i = 0; i < text.length; i += 1) {
        const ch = text.charCodeAt(i);
        h1 ^= ch;
        h1 = Math.imul(h1, 0x01000193);
        h2 ^= ch + i;
        h2 = Math.imul(h2, 0x85ebca6b);
    }
    return `v2:${text.length}:${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

/**
 * Minimal immutable receipt binding a deterministic first-turn submission ID to a
 * text digest and the exact submitted annotation revisions without keeping full
 * prompt text beyond handoff (V2R2-P1-2, V2R3-P2-7).
 */
export type SideChatFirstTurnReceipt = {
    version: 2;
    submissionId: string;
    targetSessionId: string;
    /** Compact digest of submitted text (`hashSideChatSubmittedText`); preferred over raw text. */
    submittedTextDigest: string;
    /** Legacy v2 receipts created before V2R3-P2-7 may still carry raw submittedText. */
    submittedText?: string;
    submittedAnnotations: SideChatSubmittedAnnotationRef[];
    acceptedAt: number;
};

export function doesSideChatReceiptMatchText(receipt: SideChatFirstTurnReceipt, text: string): boolean {
    if (receipt.submittedTextDigest) {
        return receipt.submittedTextDigest === hashSideChatSubmittedText(text);
    }
    return receipt.submittedText !== undefined ? receipt.submittedText === text : false;
}

export function isSideChatFirstTurnReceipt(value: unknown): value is SideChatFirstTurnReceipt {
    if (!value || typeof value !== 'object') return false;
    const r = value as Partial<SideChatFirstTurnReceipt>;
    const hasTextProof = (typeof r.submittedTextDigest === 'string' && r.submittedTextDigest.length > 0)
        || typeof r.submittedText === 'string';
    return r.version === 2
        && typeof r.submissionId === 'string' && r.submissionId.length > 0
        && typeof r.targetSessionId === 'string' && r.targetSessionId.length > 0
        && hasTextProof
        && Array.isArray(r.submittedAnnotations)
        && r.submittedAnnotations.every(
            item => Boolean(item)
                && typeof item === 'object'
                && typeof item.id === 'string' && item.id.length > 0
                && typeof item.revision === 'number' && Number.isSafeInteger(item.revision) && item.revision >= 0,
        )
        && typeof r.acceptedAt === 'number' && Number.isFinite(r.acceptedAt);
}

export type PersistedSideChatDraft = {
    version: 1;
    id: string;
    parentRootId: string;
    draftKey: string;
    launchRequestId: string;
    title: string;
    agent: PortableForkAgent;
    modelMode: string | null;
    effortLevel: string | null;
    fastMode: boolean;
    expectedCodexAccountProfileId?: string | null;
    magpieModel?: string | null;
    targetPermissionMode?: string | null;
    discussionMode?: boolean;
    draftText: string;
    pendingTargetSessionId: string | null;
    pendingTargetAttached?: boolean;
    firstTurnAccepted?: boolean;
    /** Immutable accepted-turn receipt so post-acceptance edits/annotations are never wiped (V2R2-P1-2). */
    acceptedFirstTurn?: SideChatFirstTurnReceipt;
    /** Protocol version 2+ guarantees deterministic `sidechat-first-turn:<launchRequestId>` localId (V2R2-P1-8). */
    firstTurnProtocolVersion?: number;
    spawnOutcomeUnknown?: boolean;
    createdAt: number;
};

const VALID_AGENTS = new Set<PortableForkAgent>(['claude', 'codex', 'gemini', 'antigravity', 'opencode']);

export function isPersistedSideChatDraft(value: unknown): value is PersistedSideChatDraft {
    if (!value || typeof value !== 'object') return false;
    const d = value as Partial<PersistedSideChatDraft>;
    return d.version === 1
        && typeof d.id === 'string' && d.id.length > 0
        && typeof d.parentRootId === 'string' && d.parentRootId.length > 0
        && typeof d.draftKey === 'string' && d.draftKey.startsWith('sidechat-draft:')
        && typeof d.launchRequestId === 'string' && d.launchRequestId.length > 0
        && typeof d.title === 'string'
        && typeof d.agent === 'string' && VALID_AGENTS.has(d.agent as PortableForkAgent)
        && (d.modelMode === null || typeof d.modelMode === 'string')
        && (d.effortLevel === null || typeof d.effortLevel === 'string')
        && typeof d.fastMode === 'boolean'
        && (d.discussionMode === undefined || typeof d.discussionMode === 'boolean')
        && typeof d.draftText === 'string'
        && (d.pendingTargetSessionId === null || typeof d.pendingTargetSessionId === 'string')
        && (d.pendingTargetAttached === undefined || typeof d.pendingTargetAttached === 'boolean')
        && (d.firstTurnAccepted === undefined || typeof d.firstTurnAccepted === 'boolean')
        && (d.acceptedFirstTurn === undefined || isSideChatFirstTurnReceipt(d.acceptedFirstTurn))
        && (d.firstTurnProtocolVersion === undefined || (typeof d.firstTurnProtocolVersion === 'number' && Number.isSafeInteger(d.firstTurnProtocolVersion) && d.firstTurnProtocolVersion >= 1))
        && (d.spawnOutcomeUnknown === undefined || typeof d.spawnOutcomeUnknown === 'boolean')
        && typeof d.createdAt === 'number' && Number.isFinite(d.createdAt);
}
