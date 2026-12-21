// Native platforms do not render desktop Web split-pane header controls.
export type MainHeaderSplitControlsProps = {
    /** True when the Orca split stage is currently expanded. */
    splitOpen: boolean;
    /** True when Main pane is single-tab and hosts split controls inside its own native header (Scheme A). */
    fusedHeader: boolean;
    /** Logical pane ID owning Main Chat inside the Orca split tree. */
    mainPaneId: string;
    /** Current rendered width of the Main pane (px) for compact overflow folding. */
    paneWidth: number;
    /** True on narrower desktop headers where the text label on the Sidebar button should fold to icon-only. */
    compact?: boolean;
    /** Whether additional splits can still be created (< SPLIT_MAX_LEAVES). */
    canSplitMore: boolean;
    /** Whether Main pane is currently maximized inside the split stage. */
    isMaximized: boolean;
    /** Whether Main pane is the top-rightmost visible pane and should host Collapse Split. */
    isCollapseHost: boolean;
    /** Whether Files / Diff actions are available for this session. */
    canShowFilePanel: boolean;
    /** Whether PR & CI watch is supported and eligible for this session. */
    canShowPrWatch?: boolean;
    /** Number of non-archived side chats linked to this parent conversation. */
    linkedSideChatCount?: number;
    /** True when at least one linked side chat is actively running or awaiting input/permission. */
    hasActiveSideChat?: boolean;
    /** Human-readable keyboard shortcut hint (e.g. ⌥S / Alt+S). */
    shortcutLabel?: string;
    /** ARIA keyshortcuts string (e.g. Alt+S). */
    shortcutAria?: string;
    onOpenSidebar: () => void;
    onSplitHorizontal: () => void;
    onSplitVertical: () => void;
    onAddSideChatInMain: () => void;
    onAddFilesInMain: (mode: 'allFiles' | 'changes') => void;
    onAddCapabilitiesInMain: () => void;
    onOpenPrWatchInMain?: () => void;
    onAddLinkedInMain: () => void;
    onToggleMaximize: () => void;
    onCollapseSplit: () => void;
};

export type MainPaneDragHandleProps = {
    parentRootId: string;
    paneId: string;
};

export function MainHeaderSplitControls(_props: MainHeaderSplitControlsProps) {
    return null;
}

export function MainPaneDragHandle(_props: MainPaneDragHandleProps) {
    return null;
}
