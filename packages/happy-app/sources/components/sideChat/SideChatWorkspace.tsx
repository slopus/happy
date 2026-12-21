// Native keeps the standard mobile right-drawer flow. Split-pane Side Chat is PC Web first.
import type * as React from 'react';
import type { Session } from '@/sync/storageTypes';
import type { SideChatDelegatedTaskTab, SideChatSubagentTab } from './useSideChatWorkspaceStore';

export type SubagentSplitTabMeta = {
    title?: string;
    status?: 'running' | 'completed' | 'failed' | 'cancelled' | 'attention';
    badge?: string;
    provider?: string;
};

export type MainPaneBodyRect = {
    visible: boolean;
    paneId?: string;
    x: number;
    y: number;
    width: number;
    height: number;
    /** True when Main pane holds only MAIN_SESSION_TAB_ID so its native header hosts split controls with zero stacked tab bar (Scheme A). */
    fusedHeader?: boolean;
    /** Whether additional splits can still be created (< SPLIT_MAX_LEAVES). */
    canSplitMore?: boolean;
    /** True when the Main pane is currently maximized. */
    isMaximized?: boolean;
    /** True when the Main pane sits in the top-rightmost visible slot and should host Collapse Split. */
    isCollapseHost?: boolean;
};

export type SideChatWorkspaceProps = {
    /** Logical conversation root ID owning this side-chat workspace and parent links. */
    parentRootSessionId: string;
    /** Active execution session ID used as the portable fork source and annotation owner. */
    parentExecutionSessionId: string;
    /** Full verified conversation session chain for resolving historical side-chat links. */
    parentConversationSessionIds: readonly string[];
    parentSession: Session;
    /** True ONLY when the owning route, right panel, and Side Chat tab are visible and active. */
    active: boolean;
    canShowFilePanel: boolean;
    canShowPrWatch?: boolean;
    onOpenFiles: (mode: 'allFiles' | 'changes') => void;
    onOpenCapabilities: () => void;
    renderFilesPane?: (
        mode: 'changes' | 'allFiles',
        onModeChange: (mode: 'changes' | 'allFiles') => void,
        options?: { active?: boolean },
    ) => React.ReactNode;
    renderCapabilitiesPane?: (options?: { active?: boolean }) => React.ReactNode;
    renderDelegatedTaskPane?: (
        tab: SideChatDelegatedTaskTab,
        options: { active: boolean; onCloseTab: () => void },
    ) => React.ReactNode;
    renderSubagentPane?: (
        tab: SideChatSubagentTab,
        options: { active: boolean; onCloseTab: () => void },
    ) => React.ReactNode;
    resolveSubagentTabMeta?: (
        tab: SideChatDelegatedTaskTab | SideChatSubagentTab,
    ) => SubagentSplitTabMeta | null;
    renderEmbeddedSession: (sessionId: string, options?: { active?: boolean }) => React.ReactNode;
    onTransferAnnotationsToTarget: (
        sourceSessionId: string,
        annotationIds: readonly string[],
        explicitTarget?: { tabId: string; targetKey: string; targetTitle: string; targetSessionId?: string },
    ) => Promise<boolean>;
    onReturnAnnotationsToParent?: (
        sourceSessionId: string,
        annotationIds: readonly string[],
    ) => Promise<boolean>;
    /** Tab IDs currently retained hidden in SideChatSplitStage while finalizing voice dictation (V3R3-P1-2). */
    excludedTabIds?: ReadonlySet<string>;
    /** Host safe-area bottom inset forwarded from SessionView so draft composers align with Main Chat. */
    composerBottomInset?: number;
};

export type SideChatSplitStageProps = SideChatWorkspaceProps & {
    /** False when split panel is collapsed; keeps side sessions mounted hidden without losing scroll or dictation (V3R1-P2-4). */
    visible?: boolean;
    /** Fuse Main pane controls into Main Chat's native header when Main pane holds only MAIN_SESSION_TAB_ID (Scheme A). */
    fuseMainHeader?: boolean;
    stageWidth: number;
    stageHeight: number;
    paneSurfaceColor?: string;
    onMainPaneRectChange: (rect: MainPaneBodyRect) => void;
    /** Imperatively syncs unpinned Main Chat horizontal scroll translation without React re-renders. */
    onMainPaneScrollOffsetChange?: (offsetX: number) => void;
    /** Registers a Web wheel bridge so horizontal swipes over unpinned Main Chat glide the strip smoothly. */
    onRegisterMainWheelForwarder?: (forwarder: ((event: WheelEvent) => void) | null) => void;
    onCollapseSplit: () => void;
};

export type SplitStageLayoutMode = 'strip' | 'grid';

export function getSplitStripLayoutMode(): SplitStageLayoutMode {
    return 'grid';
}

export function setSplitStripLayoutMode(_mode: SplitStageLayoutMode): void {
    // No-op on native mobile.
}

export function SideChatWorkspace(_props: SideChatWorkspaceProps) {
    return null;
}

export function SideChatSplitStage(_props: SideChatSplitStageProps) {
    return null;
}
