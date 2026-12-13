import {
    draggable,
    dropTargetForElements,
    monitorForElements,
} from '@atlaskit/pragmatic-drag-and-drop/element/adapter';
import { setCustomNativeDragPreview } from '@atlaskit/pragmatic-drag-and-drop/element/set-custom-native-drag-preview';
import { detectSplitDropZone, type SplitDropZone } from './splitPaneTree';

export type SplitTabDragPayload = {
    type: 'paws-split-tab-drag';
    parentRootId: string;
    tabId: string;
    sourcePaneId: string;
    title: string;
};

const PAYLOAD_TYPE = 'paws-split-tab-drag';
let activeDrag: SplitTabDragPayload | null = null;
const activeListeners = new Set<(payload: SplitTabDragPayload | null) => void>();
let monitorInstalled = false;

function isSplitTabDragPayload(data: Record<string, unknown> | undefined): data is SplitTabDragPayload {
    return Boolean(
        data
        && data.type === PAYLOAD_TYPE
        && typeof data.parentRootId === 'string'
        && typeof data.tabId === 'string'
        && typeof data.sourcePaneId === 'string'
        && typeof data.title === 'string',
    );
}

function setActiveDrag(next: SplitTabDragPayload | null) {
    activeDrag = next;
    for (const listener of activeListeners) listener(next);
}

function ensureMonitor() {
    if (monitorInstalled || typeof window === 'undefined') return;
    monitorInstalled = true;
    monitorForElements({
        canMonitor: ({ source }) => isSplitTabDragPayload(source.data),
        onDragStart: ({ source }) => {
            if (isSplitTabDragPayload(source.data)) setActiveDrag(source.data);
        },
        onDrop: () => {
            setActiveDrag(null);
        },
    });
}

export function getActiveSplitTabDrag(): SplitTabDragPayload | null {
    return activeDrag;
}

export function subscribeSplitTabDragActive(
    listener: (payload: SplitTabDragPayload | null) => void,
): () => void {
    ensureMonitor();
    activeListeners.add(listener);
    return () => {
        activeListeners.delete(listener);
    };
}

export function registerDraggableSplitTab(
    element: HTMLElement | null,
    args: {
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
    if (!element || args.disabled || typeof document === 'undefined') return () => {};
    ensureMonitor();
    return draggable({
        element,
        getInitialData: (): SplitTabDragPayload => ({
            type: PAYLOAD_TYPE,
            parentRootId: args.parentRootId,
            tabId: args.tabId,
            sourcePaneId: args.sourcePaneId,
            title: args.title,
        }),
        onGenerateDragPreview: ({ nativeSetDragImage }) => {
            setCustomNativeDragPreview({
                nativeSetDragImage,
                getOffset: () => ({ x: 16, y: 14 }),
                render: ({ container }) => {
                    const pill = document.createElement('div');
                    pill.textContent = args.title;
                    pill.style.padding = '5px 12px';
                    pill.style.borderRadius = '999px';
                    pill.style.fontSize = '12px';
                    pill.style.fontWeight = '600';
                    pill.style.maxWidth = '200px';
                    pill.style.overflow = 'hidden';
                    pill.style.textOverflow = 'ellipsis';
                    pill.style.whiteSpace = 'nowrap';
                    pill.style.boxShadow = '0 6px 18px rgba(0, 0, 0, 0.25)';
                    pill.style.background = args.previewSurface ?? 'Canvas';
                    pill.style.color = args.previewTextColor ?? 'CanvasText';
                    pill.style.border = `1px solid ${args.previewBorderColor ?? 'ButtonBorder'}`;
                    container.appendChild(pill);
                },
            });
        },
    });
}

export function registerSplitPaneDropZone(
    element: HTMLElement | null,
    args: {
        parentRootId: string;
        paneId: string;
        canSplitSelf?: boolean;
        onZoneChange?: (zone: SplitDropZone | null) => void;
        onDropTab: (payload: SplitTabDragPayload, zone: SplitDropZone) => void;
    },
): () => void {
    if (!element) return () => {};
    ensureMonitor();
    let currentZone: SplitDropZone | null = null;

    const computeZone = (source: Record<string, unknown>, clientX: number, clientY: number): SplitDropZone => {
        const rect = element.getBoundingClientRect();
        const isSamePane = isSplitTabDragPayload(source) && source.sourcePaneId === args.paneId;
        const allowEdgeSplit = !isSamePane || Boolean(args.canSplitSelf);
        return detectSplitDropZone(clientX, clientY, rect, allowEdgeSplit);
    };

    return dropTargetForElements({
        element,
        canDrop: ({ source }) => (
            isSplitTabDragPayload(source.data)
            && source.data.parentRootId === args.parentRootId
        ),
        onDragEnter: ({ source, location }) => {
            const next = computeZone(source.data, location.current.input.clientX, location.current.input.clientY);
            if (next !== currentZone) {
                currentZone = next;
                args.onZoneChange?.(next);
            }
        },
        onDrag: ({ source, location }) => {
            const next = computeZone(source.data, location.current.input.clientX, location.current.input.clientY);
            if (next !== currentZone) {
                currentZone = next;
                args.onZoneChange?.(next);
            }
        },
        onDragLeave: () => {
            if (currentZone !== null) {
                currentZone = null;
                args.onZoneChange?.(null);
            }
        },
        onDrop: ({ source, location }) => {
            const zone = computeZone(source.data, location.current.input.clientX, location.current.input.clientY);
            currentZone = null;
            args.onZoneChange?.(null);
            if (isSplitTabDragPayload(source.data)) {
                args.onDropTab(source.data, zone);
            }
        },
    });
}
