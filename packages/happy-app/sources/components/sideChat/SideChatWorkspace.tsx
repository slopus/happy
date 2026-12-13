// Native keeps the standard mobile right-drawer flow. Split-pane Side Chat is PC Web first.
import type * as React from 'react';
import type { Session } from '@/sync/storageTypes';

export type MainPaneBodyRect = {
    visible: boolean;
    paneId?: string;
    x: number;
    y: number;
    width: number;
    height: number;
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
    onOpenFiles: (mode: 'allFiles' | 'changes') => void;
    onOpenCapabilities: () => void;
    renderFilesPane?: (
        mode: 'changes' | 'allFiles',
        onModeChange: (mode: 'changes' | 'allFiles') => void,
        options?: { active?: boolean },
    ) => React.ReactNode;
    renderCapabilitiesPane?: (options?: { active?: boolean }) => React.ReactNode;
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
};

export type SideChatSplitStageProps = SideChatWorkspaceProps & {
    /** False when split panel is collapsed; keeps side sessions mounted hidden without losing scroll or dictation (V3R1-P2-4). */
    visible?: boolean;
    stageWidth: number;
    stageHeight: number;
    paneSurfaceColor?: string;
    onMainPaneRectChange: (rect: MainPaneBodyRect) => void;
    onCollapseSplit: () => void;
};

export function SideChatWorkspace(_props: SideChatWorkspaceProps) {
    return null;
}

export function SideChatSplitStage(_props: SideChatSplitStageProps) {
    return null;
}
