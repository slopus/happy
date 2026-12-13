export type AnnotationDragPayload = {
    type: 'paws-annotation-drag';
    sourceSessionId: string;
    annotationIds: readonly string[];
    numbers: readonly number[];
};

export type AnnotationDragPreviewColors = {
    background: string;
    color: string;
    borderColor?: string;
};

export function subscribeAnnotationDragActive(_listener: () => void): () => void {
    return () => {};
}

export function getActiveAnnotationDrag(): AnnotationDragPayload | null {
    return null;
}

export function registerAnnotationDraggable(_args: {
    element: HTMLElement;
    getPayload: () => AnnotationDragPayload | null;
    getPreviewColors?: () => AnnotationDragPreviewColors;
    onDragStart?: (payload: AnnotationDragPayload) => void;
    onDrop?: () => void;
}): () => void {
    return () => {};
}

export function registerAnnotationDropTarget(_args: {
    element: HTMLElement;
    targetKey: string;
    canDrop?: (payload: AnnotationDragPayload) => boolean;
    onDragEnter?: (payload: AnnotationDragPayload) => void;
    onDragLeave?: () => void;
    onDrop: (payload: AnnotationDragPayload) => void;
}): () => void {
    return () => {};
}
