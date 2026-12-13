import type { SplitDropZone } from './splitPaneTree';

export type SplitTabDragPayload = {
    type: 'paws-split-tab-drag';
    parentRootId: string;
    tabId: string;
    sourcePaneId: string;
    title: string;
};

export function registerDraggableSplitTab(
    _element: HTMLElement | null,
    _args: {
        parentRootId: string;
        tabId: string;
        sourcePaneId: string;
        title: string;
        disabled?: boolean;
        previewSurface?: string;
        previewTextColor?: string;
        previewBorderColor?: string;
    },
): () => void {
    return () => {};
}

export function registerSplitPaneDropZone(
    _element: HTMLElement | null,
    _args: {
        parentRootId: string;
        paneId: string;
        canSplitSelf?: boolean;
        onZoneChange?: (zone: SplitDropZone | null) => void;
        onDropTab: (payload: SplitTabDragPayload, zone: SplitDropZone) => void;
    },
): () => void {
    return () => {};
}

export function subscribeSplitTabDragActive(
    _listener: (payload: SplitTabDragPayload | null) => void,
): () => void {
    return () => {};
}

export function getActiveSplitTabDrag(): SplitTabDragPayload | null {
    return null;
}
