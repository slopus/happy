import { draggable, dropTargetForElements, type ElementDragPayload } from '@atlaskit/pragmatic-drag-and-drop/adapter/element-adapter';
import { setCustomNativeDragPreview } from '@atlaskit/pragmatic-drag-and-drop/element/set-custom-native-drag-preview';
import type { AnnotationDragPayload, AnnotationDragPreviewColors } from './annotationDrag';

export type { AnnotationDragPayload, AnnotationDragPreviewColors };

let activeDrag: AnnotationDragPayload | null = null;
const dragListeners = new Set<() => void>();

function setActiveDrag(next: AnnotationDragPayload | null) {
    if (activeDrag === next) return;
    activeDrag = next;
    dragListeners.forEach(listener => listener());
}

export function subscribeAnnotationDragActive(listener: () => void): () => void {
    dragListeners.add(listener);
    return () => { dragListeners.delete(listener); };
}

export function getActiveAnnotationDrag(): AnnotationDragPayload | null {
    return activeDrag;
}

function readAnnotationDragPayload(source: ElementDragPayload): AnnotationDragPayload | null {
    const data = source.data as Partial<AnnotationDragPayload>;
    if (data.type !== 'paws-annotation-drag') return null;
    if (typeof data.sourceSessionId !== 'string' || !data.sourceSessionId) return null;
    if (!Array.isArray(data.annotationIds) || data.annotationIds.length === 0) return null;
    if (!data.annotationIds.every(id => typeof id === 'string' && id.length > 0)) return null;
    const numbers = Array.isArray(data.numbers) ? data.numbers.filter(n => typeof n === 'number') : [];
    return {
        type: 'paws-annotation-drag',
        sourceSessionId: data.sourceSessionId,
        annotationIds: data.annotationIds,
        numbers,
    };
}

export function registerAnnotationDraggable({
    element,
    getPayload,
    getPreviewColors,
    onDragStart,
    onDrop,
}: {
    element: HTMLElement;
    getPayload: () => AnnotationDragPayload | null;
    getPreviewColors?: () => AnnotationDragPreviewColors;
    onDragStart?: (payload: AnnotationDragPayload) => void;
    onDrop?: () => void;
}): () => void {
    return draggable({
        element,
        canDrag: () => getPayload() !== null,
        getInitialData: () => {
            const payload = getPayload();
            return payload ? { ...payload } : {};
        },
        onGenerateDragPreview: ({ nativeSetDragImage, source }) => {
            const payload = readAnnotationDragPayload(source);
            if (!payload) return;
            const colors = getPreviewColors?.();
            setCustomNativeDragPreview({
                nativeSetDragImage,
                render: ({ container }) => {
                    const badge = document.createElement('div');
                    const nums = payload.numbers.map(n => `#${n}`).join(' ');
                    badge.textContent = payload.annotationIds.length > 1
                        ? `${payload.annotationIds.length} · ${nums}`
                        : (nums || '#');
                    const forcedColors = typeof window !== 'undefined'
                        && typeof window.matchMedia === 'function'
                        && window.matchMedia('(forced-colors: active)').matches;
                    Object.assign(badge.style, {
                        padding: '6px 12px',
                        borderRadius: '999px',
                        background: forcedColors ? 'Canvas' : (colors?.background ?? 'CanvasText'),
                        color: forcedColors ? 'CanvasText' : (colors?.color ?? 'Canvas'),
                        border: `1px solid ${forcedColors ? 'CanvasText' : (colors?.borderColor ?? 'transparent')}`,
                        fontSize: '12px',
                        fontWeight: '600',
                        fontFamily: 'inherit',
                        whiteSpace: 'nowrap',
                    });
                    container.appendChild(badge);
                },
            });
        },
        onDragStart: ({ source }) => {
            const payload = readAnnotationDragPayload(source);
            if (!payload) return;
            setActiveDrag(payload);
            onDragStart?.(payload);
        },
        onDrop: () => {
            setActiveDrag(null);
            onDrop?.();
        },
    });
}

export function registerAnnotationDropTarget({
    element,
    targetKey,
    canDrop,
    onDragEnter,
    onDragLeave,
    onDrop,
}: {
    element: HTMLElement;
    targetKey: string;
    canDrop?: (payload: AnnotationDragPayload) => boolean;
    onDragEnter?: (payload: AnnotationDragPayload) => void;
    onDragLeave?: () => void;
    onDrop: (payload: AnnotationDragPayload) => void;
}): () => void {
    return dropTargetForElements({
        element,
        canDrop: ({ source }) => {
            const payload = readAnnotationDragPayload(source);
            if (!payload || payload.sourceSessionId === targetKey) return false;
            return canDrop ? canDrop(payload) : true;
        },
        getDropEffect: () => 'move',
        onDragEnter: ({ source }) => {
            const payload = readAnnotationDragPayload(source);
            if (payload) onDragEnter?.(payload);
        },
        onDragLeave: () => {
            onDragLeave?.();
        },
        onDrop: ({ source }) => {
            const payload = readAnnotationDragPayload(source);
            setActiveDrag(null);
            onDragLeave?.();
            if (payload && payload.sourceSessionId !== targetKey && (!canDrop || canDrop(payload))) {
                onDrop(payload);
            }
        },
    });
}
